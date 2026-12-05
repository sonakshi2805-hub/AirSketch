# AirSketch

Draw in the air with your fingertip. Python (FastAPI + MediaPipe) tracks your hands; the browser draws.

## Run
```
pip install -r requirements.txt
uvicorn main:app --port 8000
```
Open http://localhost:8000 and allow the camera. Use a single browser tab.

## Project tree
```
airsketch/
├── main.py              FastAPI app: serves the page, WebSocket /ws (one tracker per connection)
├── tracker.py           MediaPipe wrapper: tracking mode, edge padding, JPEG in -> landmarks out
├── gestures.py          Pure gesture logic: angles, poses (with hysteresis), debounce, hand slots, plausibility
├── hand_landmarker.task MediaPipe model (downloaded automatically if missing)
├── requirements.txt / requirements-dev.txt
├── static/
│   ├── index.html       Markup: sidebar, toolbar, canvases, help container
│   ├── style.css        Theme (indigo base, magenta/violet/cyan accents, glass panels)
│   ├── app.js           Engine: transport, strokes, history (undo/redo), opacity, settings, preview, save
│   └── help.js          Instruction page: hand diagrams, animated demos, live detector
└── tests/
    ├── test_gestures.py, test_tracker.py   unit tests (plain asserts; also run under pytest)
    └── browser/                            headless-Chrome checks with a fake camera (see below)
```

## Gestures
| Gesture | Pose | Ring colour |
|---|---|---|
| Draw | index up, other three fingers curled (thumb ignored) | green |
| Lift & move | raise the middle finger too (peace sign), or curl the index | white |
| Erase | open palm, all four fingers straight (short hold) | red |
| Two hands | each hand has its own colour and stroke | - |

## Shortcuts
Ctrl+Z undo · Ctrl+Y / Ctrl+Shift+Z redo · Ctrl+S save PNG · ? or H help · Esc close help

## Tuning
* Pose angle limits: top of `gestures.py` (`DRAW_*`, `PALM_*`).
* Tracking: environment variables `AIRSKETCH_PAD`, `AIRSKETCH_DETECT`, `AIRSKETCH_PRESENCE`, `AIRSKETCH_TRACK` (see `tracker.py`).
* Tick "Show tracking" in the sidebar to see the hand skeleton the tracker found.

## Tests
```
python tests/test_gestures.py         # or: pytest tests
pip install -r requirements-dev.txt && playwright install chromium
python tests/browser/run_all.py       # takes a few minutes; each script prints its checks
```
