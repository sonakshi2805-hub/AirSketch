"""Pure gesture logic (no MediaPipe / OpenCV imports) so it is unit-testable.

Landmarks are a sequence of (x, y) normalized points, MediaPipe 21-point layout.
Landmark 0 (wrist) is deliberately never used.
"""
import math
from dataclasses import dataclass, field

# Tunables. Each pose has a strict ENTER threshold and a looser STAY threshold (hysteresis),
# so a finger hovering near the limit does not flicker the pen up and down mid-stroke.
DRAW_INDEX_ENTER, DRAW_INDEX_STAY = 160, 148     # index PIP angle must exceed this (straight)
DRAW_OTHERS_ENTER, DRAW_OTHERS_STAY = 140, 158   # middle/ring/pinky PIP angle must stay below this (curled)
PALM_ENTER, PALM_STAY = 152, 135                 # all four fingers must exceed this (open palm)

# Plausibility: reject detections whose proportions no real hand has (e.g. a sliver found in a face).
MIN_PALM = 0.02                  # knuckle-to-knuckle width, in frame heights (3-D)
FINGER_PALM_RATIO = (0.6, 2.4)   # middle finger bone length / palm width; real hands measure ~1.0-1.4

INDEX = (5, 6, 7, 8)    # MCP, PIP, DIP, TIP
MIDDLE = (9, 10, 11, 12)
RING = (13, 14, 15, 16)
PINKY = (17, 18, 19, 20)


def dist(a, b):
    return math.dist(a, b)          # works for 2-D and 3-D points


def angle(a, b, c):
    """Angle in degrees at point b (2-D or 3-D)."""
    v1 = [p - q for p, q in zip(a, b)]
    v2 = [p - q for p, q in zip(c, b)]
    n = math.sqrt(sum(x * x for x in v1)) * math.sqrt(sum(x * x for x in v2))
    if n == 0:
        return 180.0
    cos = max(-1.0, min(1.0, sum(x * y for x, y in zip(v1, v2)) / n))
    return math.degrees(math.acos(cos))


def to_metric(lm, aspect):
    """Normalized landmarks -> undistorted units (frame height = 1).

    MediaPipe normalizes x by width and y by height, so on a 16:9 frame the same
    finger bend measures a different angle depending on which way the hand points.
    x and z share a scale, so both are multiplied by width/height.
    """
    return [(p[0] * aspect, p[1], (p[2] * aspect) if len(p) > 2 else 0.0) for p in lm]


def is_plausible_hand(lm, aspect=1.0):
    """Reject detections whose proportions no real hand has.

    Uses the summed bone lengths of the middle finger (MCP->PIP->DIP->TIP), not the straight
    knuckle-to-tip distance, so the test does not change when the finger is curled.
    """
    m = to_metric(lm, aspect)
    palm = dist(m[5], m[17])
    if palm < MIN_PALM:
        return False
    finger = dist(m[9], m[10]) + dist(m[10], m[11]) + dist(m[11], m[12])
    return FINGER_PALM_RATIO[0] <= finger / palm <= FINGER_PALM_RATIO[1]


def pip_angle(lm, finger):
    mcp, pip, dip, _ = finger
    return angle(lm[mcp], lm[pip], lm[dip])


def palm_center(lm):
    """Mean (x, y) of the four knuckles (MCP joints). Wrist excluded."""
    pts = [lm[i] for i in (5, 9, 13, 17)]
    return (sum(p[0] for p in pts) / 4, sum(p[1] for p in pts) / 4)


def is_palm_pose(lm, active=False):
    """Open palm: all four fingers straight. `active` = already erasing -> looser limit."""
    t = PALM_STAY if active else PALM_ENTER
    return all(pip_angle(lm, f) > t for f in (INDEX, MIDDLE, RING, PINKY))


def is_draw_pose(lm, active=False):
    """Pointing: index straight, middle/ring/pinky curled. Thumb ignored.

    active=False uses the strict ENTER limits (this is also what "pen firmly down" means);
    active=True uses the looser STAY limits. Rotation-invariant: joint angles only.
    Exclusive with the palm pose, which needs middle/ring/pinky straight.
    """
    idx_min = DRAW_INDEX_STAY if active else DRAW_INDEX_ENTER
    oth_max = DRAW_OTHERS_STAY if active else DRAW_OTHERS_ENTER
    return (pip_angle(lm, INDEX) > idx_min
            and all(pip_angle(lm, f) < oth_max for f in (MIDDLE, RING, PINKY)))


@dataclass
class Debouncer:
    on_frames: int = 5
    off_frames: int = 5
    active: bool = False
    _count: int = 0

    def update(self, raw: bool) -> bool:
        if raw != self.active:
            self._count += 1
            if self._count >= (self.on_frames if raw else self.off_frames):
                self.active, self._count = raw, 0
        else:
            self._count = 0
        return self.active


@dataclass
class HandState:
    """Gesture state for one tracked hand slot."""
    erase: Debouncer = field(default_factory=lambda: Debouncer(5, 5))
    draw: Debouncer = field(default_factory=lambda: Debouncer(2, 3))

    def update(self, lm, aspect=1.0):
        """lm: normalized (x, y[, z]) landmarks; aspect: frame width / height.

        Returns mode (debounced: draw / erase / idle) and `down`: the instantaneous strict
        pen-down test. The browser uses `down` to trim the hook left while a finger lifts and
        to recover the first frames lost to the on-debounce.
        """
        m = to_metric(lm, aspect)
        erasing = self.erase.update(is_palm_pose(m, self.erase.active))
        drawing = self.draw.update(is_draw_pose(m, self.draw.active) and not erasing)
        mode = "erase" if erasing else "draw" if drawing else "idle"
        return {"mode": mode, "down": bool(is_draw_pose(m) and not erasing),
                "tip": [lm[8][0], lm[8][1]], "center": list(palm_center(lm))}


class HandSlots:
    """Gives each physical hand a stable slot id (0 or 1).

    MediaPipe's output order is NOT stable, and a hand can vanish for a few frames. Each detection is
    matched to the slot whose PREDICTED position (last position + velocity) is nearest. Prediction is
    what keeps identities straight when two hands cross: at the crossing point they overlap, but their
    velocities still tell them apart on the next frame. An empty slot is reserved for `grace` frames so
    a brief dropout does not hand it to the other hand.
    """

    MAX_SPEED = 0.12     # clamp on estimated per-frame velocity (frame heights) to ignore glitches

    def __init__(self, max_jump=0.35, grace=8, n=2, predict=True):
        self.max_jump, self.grace, self.n, self.predict = max_jump, grace, n, predict
        self.slots = {}   # slot id -> {"pos": (x, y), "vel": (vx, vy), "missed": int}

    def _expected(self, s):
        if not self.predict:
            return s["pos"]
        k = s["missed"] + 1
        return (s["pos"][0] + s["vel"][0] * k, s["pos"][1] + s["vel"][1] * k)

    def assign(self, centers):
        """centers: palm centers of this frame's detections. Returns {slot: detection index}."""
        pairs = sorted((dist(c, self._expected(s)), di, sid)
                       for di, c in enumerate(centers) for sid, s in self.slots.items())
        out, used_d = {}, set()
        for d, di, sid in pairs:
            if d > self.max_jump:
                break
            if di in used_d or sid in out:
                continue
            out[sid] = di
            used_d.add(di)
        for di in range(len(centers)):
            if di in used_d:
                continue
            free = next((k for k in range(self.n) if k not in self.slots and k not in out), None)
            if free is None:
                continue
            out[free] = di
            used_d.add(di)
        for sid in list(self.slots):
            if sid not in out:
                self.slots[sid]["missed"] += 1
                if self.slots[sid]["missed"] > self.grace:
                    del self.slots[sid]
        for sid, di in out.items():
            c, old = centers[di], self.slots.get(sid)
            vel = (0.0, 0.0)
            if old:
                gap = old["missed"] + 1
                raw = ((c[0] - old["pos"][0]) / gap, (c[1] - old["pos"][1]) / gap)
                vel = tuple(max(-self.MAX_SPEED, min(self.MAX_SPEED, 0.5 * o + 0.5 * r))
                            for o, r in zip(old["vel"], raw))     # light smoothing
            self.slots[sid] = {"pos": c, "vel": vel, "missed": 0}
        return out
