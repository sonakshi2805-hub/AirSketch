import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))


def test_unpad_maps_back_to_original_frame():
    from tracker import unpad
    w, h, px, py = 640, 360, 77, 43
    W, H = w + 2 * px, h + 2 * py
    # a point at the original frame's top-left / centre / bottom-right corner
    pts = [((px) / W, (py) / H, 0.0), (0.5, 0.5, 0.0), ((px + w) / W, (py + h) / H, 0.0)]
    out = unpad(pts, W, H, px, py, w, h)
    assert [round(v, 6) for v in out[0][:2]] == [0.0, 0.0]
    assert [round(v, 6) for v in out[1][:2]] == [0.5, 0.5]
    assert [round(v, 6) for v in out[2][:2]] == [1.0, 1.0]
    # a fingertip in the black border (beyond the camera edge) maps OUTSIDE 0..1
    assert unpad([(0.01, 0.5, 0.0)], W, H, px, py, w, h)[0][0] < 0


def test_video_timestamps_strictly_increase_even_if_clock_stalls(monkeypatch=None):
    import time, tracker
    t = tracker.HandTracker.__new__(tracker.HandTracker)
    t._last_ts = 0
    real = time.monotonic
    time.monotonic = lambda: 1000.0                      # frozen clock
    try:
        seq = [t._next_ts() for _ in range(4)]
    finally:
        time.monotonic = real
    assert seq == sorted(set(seq)) and len(seq) == 4
