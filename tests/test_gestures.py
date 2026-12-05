import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from gestures import Debouncer, angle


def test_angle_straight_and_right():
    assert round(angle((0, 0), (1, 0), (2, 0))) == 180
    assert round(angle((0, 1), (0, 0), (1, 0))) == 90


def test_debouncer_needs_consecutive_frames():
    d = Debouncer(3, 3)
    assert [d.update(True) for _ in range(3)] == [False, False, True]
    assert d.update(False) is True          # one miss does not release
    d.update(True)                          # streak resets
    assert [d.update(False) for _ in range(3)] == [True, True, False]


def test_slots_survive_dropout_and_reorder():
    from gestures import HandSlots
    s = HandSlots()
    assert s.assign([(0.2, 0.5), (0.8, 0.5)]) == {0: 0, 1: 1}
    # detection order flips: slots must follow the hands, not the list order
    assert s.assign([(0.8, 0.5), (0.2, 0.5)]) == {1: 0, 0: 1}
    # left hand lost for a frame: right hand keeps slot 1
    assert s.assign([(0.8, 0.5)]) == {1: 0}
    # left hand returns: gets slot 0 back
    assert s.assign([(0.21, 0.5), (0.8, 0.5)]) == {0: 0, 1: 1}


def _hand(curled):
    """Synthetic hand, fingers pointing up. curled = set of finger names to curl."""
    lm = [(0.5, 0.9)] * 21
    lm = list(lm)
    for name, base, x in (("index", 5, .40), ("middle", 9, .47), ("ring", 13, .54), ("pinky", 17, .61)):
        lm[base] = (x, 0.5); lm[base + 1] = (x, 0.4)
        if name in curled:
            lm[base + 2] = (x + .05, 0.45); lm[base + 3] = (x + .05, 0.52)
        else:
            lm[base + 2] = (x, 0.3); lm[base + 3] = (x, 0.2)
    return lm


def test_pointing_draws_palm_erases_fist_neither():
    from gestures import is_draw_pose, is_palm_pose
    point = _hand({"middle", "ring", "pinky"})
    palm = _hand(set())
    fist = _hand({"index", "middle", "ring", "pinky"})
    peace = _hand({"ring", "pinky"})
    assert is_draw_pose(point) and not is_palm_pose(point)
    assert is_palm_pose(palm) and not is_draw_pose(palm)
    assert not is_draw_pose(fist) and not is_palm_pose(fist)
    assert not is_draw_pose(peace)          # two fingers up = ignored


def test_angle_is_3d_so_depth_counts():
    # finger pointing at the camera: tiny x/y spread, big z. Truly straight => ~180 degrees.
    a, b, c = (0, 0, 0), (0.004, -0.008, -0.045), (0.008, -0.016, -0.09)
    assert angle(a, b, c) > 175
    assert angle(a[:2], b[:2], c[:2]) > 175      # collinear in 2-D too (jitter is what breaks 2-D)
    # same finger with a small x/y bend: 3-D says still nearly straight, 2-D exaggerates it
    c2 = (0.02, -0.0, -0.09)
    assert angle(a, b, c2) > 150


def test_aspect_correction_removes_orientation_bias():
    import math
    from gestures import to_metric
    W, H = 640, 360

    def measured(axis_deg, true_bend, use_metric):
        ax = math.radians(axis_deg)
        mcp = (300, 180)
        pip = (mcp[0] + 40 * math.cos(ax), mcp[1] + 40 * math.sin(ax))
        bd = ax + math.radians(180 - true_bend)
        dip = (pip[0] + 40 * math.cos(bd), pip[1] + 40 * math.sin(bd))
        n = [(x / W, y / H, 0.0) for x, y in (mcp, pip, dip)]
        if use_metric:
            n = to_metric(n, W / H)
        return angle(*n)
    for axis in (0, 30, 60, 90):
        assert abs(measured(axis, 150, True) - 150) < 0.5          # orientation no longer matters
    assert abs(measured(0, 150, False) - 150) > 10                 # the old behaviour was biased


def test_handstate_reports_normalized_coords_and_modes():
    from gestures import HandState
    st = HandState()
    point = _hand({"middle", "ring", "pinky"})
    out = None
    for _ in range(3):
        out = st.update(point, aspect=16 / 9)
    assert out["mode"] == "draw" and out["tip"] == [point[8][0], point[8][1]]
    palm = _hand(set())
    for _ in range(6):
        out = st.update(palm, aspect=16 / 9)
    assert out["mode"] == "erase"


def _with_index_angle(theta):
    import math
    lm = list(_hand({"middle", "ring", "pinky"}))
    x = lm[5][0]
    phi = math.radians(180 - theta)
    lm[7] = (x + 0.1 * math.sin(phi), 0.4 - 0.1 * math.cos(phi))
    return lm


def test_hysteresis_enter_strict_stay_loose():
    from gestures import is_draw_pose
    borderline = _with_index_angle(154)           # between STAY (148) and ENTER (160)
    assert not is_draw_pose(borderline)                 # cannot START a stroke
    assert is_draw_pose(borderline, active=True)        # but does not END one
    assert not is_draw_pose(_with_index_angle(140), active=True)   # a clear curl still ends it


def test_down_flag_is_strict_and_instantaneous():
    from gestures import HandState
    st = HandState()
    good, loose = _with_index_angle(175), _with_index_angle(154)
    for _ in range(3):
        out = st.update(good)
    assert out["mode"] == "draw" and out["down"] is True
    out = st.update(loose)                              # mode stays draw (hysteresis) ...
    assert out["mode"] == "draw" and out["down"] is False   # ... but pen is no longer firmly down


def test_plausibility_rejects_slivers_keeps_real_proportions():
    from gestures import is_plausible_hand

    def hand_with(palm, bone, curled=False):
        """Middle finger of total bone length 3*bone, straight or folded; palm width `palm`."""
        lm = [(0.5, 0.5, 0.0)] * 21
        lm = list(lm)
        lm[5], lm[17] = (0.5 - palm / 2, 0.5, 0.0), (0.5 + palm / 2, 0.5, 0.0)
        lm[9] = (0.5, 0.5, 0.0); lm[10] = (0.5, 0.5 - bone, 0.0)
        if curled:   # PIP bent back toward the palm: same bones, tip close to the knuckle
            lm[11] = (0.5 + bone, 0.5 - bone, 0.0); lm[12] = (0.5 + bone, 0.5, 0.0)
        else:
            lm[11] = (0.5, 0.5 - 2 * bone, 0.0); lm[12] = (0.5, 0.5 - 3 * bone, 0.0)
        return lm
    assert is_plausible_hand(hand_with(0.09, 0.033))                   # normal, straight
    assert is_plausible_hand(hand_with(0.09, 0.033, curled=True))      # SAME hand, finger curled (drawing pose!)
    assert is_plausible_hand(hand_with(0.09, 0.045))                   # long fingers
    assert not is_plausible_hand(hand_with(0.034, 0.032))              # the face sliver (ratio ~2.8)
    assert not is_plausible_hand(hand_with(0.01, 0.01))                # too small to be a hand
