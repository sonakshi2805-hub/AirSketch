"""MediaPipe hand tracking only. Takes JPEG bytes, returns landmarks + frame aspect.

One HandTracker per camera stream: VIDEO mode keeps tracking state between frames, so a hand
that was found stays locked on through motion, rotation, partial occlusion and a face behind it,
instead of being re-detected from scratch every frame.
"""
import os
import threading
import time
import urllib.request

import cv2
import mediapipe as mp
import numpy as np
from mediapipe.tasks import python
from mediapipe.tasks.python import vision

MODEL_URL = ("https://storage.googleapis.com/mediapipe-models/hand_landmarker/"
             "hand_landmarker/float16/1/hand_landmarker.task")

# Tunables (env overrides for quick experiments)
PAD = float(os.environ.get("AIRSKETCH_PAD", "0.12"))        # black border added on every side
DETECT_CONF = float(os.environ.get("AIRSKETCH_DETECT", "0.5"))   # find a new hand
PRESENCE_CONF = float(os.environ.get("AIRSKETCH_PRESENCE", "0.5"))
TRACK_CONF = float(os.environ.get("AIRSKETCH_TRACK", "0.5"))     # keep following a known hand


def ensure_model(path):
    if not os.path.exists(path):
        urllib.request.urlretrieve(MODEL_URL, path)


def unpad(hand, W, H, px, py, w, h):
    """Landmarks normalized to the PADDED frame -> normalized to the ORIGINAL frame.

    Values fall outside 0..1 when a fingertip is beyond the camera edge. z shares x's scale.
    """
    return [((p[0] * W - px) / w, (p[1] * H - py) / h, p[2] * W / w) for p in hand]


class HandTracker:
    def __init__(self, model_path="hand_landmarker.task"):
        ensure_model(model_path)
        opts = vision.HandLandmarkerOptions(
            base_options=python.BaseOptions(model_asset_path=model_path),
            num_hands=2, running_mode=vision.RunningMode.VIDEO,
            min_hand_detection_confidence=DETECT_CONF,
            min_hand_presence_confidence=PRESENCE_CONF,
            min_tracking_confidence=TRACK_CONF)
        self._lm = vision.HandLandmarker.create_from_options(opts)
        self._lock = threading.Lock()
        self._last_ts = 0

    def _next_ts(self):
        ts = int(time.monotonic() * 1000)
        if ts <= self._last_ts:          # VIDEO mode demands strictly increasing timestamps
            ts = self._last_ts + 1
        self._last_ts = ts
        return ts

    def detect(self, jpeg: bytes):
        """Returns (hands, aspect).

        hands  : list of hands, each 21 (x, y, z); x, y normalized to the original frame (may leave 0..1).
        aspect : original frame width / height (angles must be measured without stretching).
        Empty or undecodable input yields ([], 1.0) instead of raising.
        """
        if not jpeg:
            return [], 1.0
        bgr = cv2.imdecode(np.frombuffer(jpeg, np.uint8), cv2.IMREAD_COLOR)
        if bgr is None:
            return [], 1.0
        h, w = bgr.shape[:2]
        px, py = int(w * PAD), int(h * PAD)
        if px or py:
            bgr = cv2.copyMakeBorder(bgr, py, py, px, px, cv2.BORDER_CONSTANT, value=(0, 0, 0))
        H, W = bgr.shape[:2]
        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
        img = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
        with self._lock:
            res = self._lm.detect_for_video(img, self._next_ts())
        return [unpad([(p.x, p.y, p.z) for p in hand], W, H, px, py, w, h)
                for hand in res.hand_landmarks], w / h

    def close(self):
        self._lm.close()
