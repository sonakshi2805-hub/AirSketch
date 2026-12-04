import asyncio
import json
import logging
from pathlib import Path

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles

from gestures import HandSlots, HandState, is_plausible_hand, palm_center, to_metric
from tracker import HandTracker, ensure_model

log = logging.getLogger("airsketch")
BASE = Path(__file__).parent
MODEL = str(BASE / "hand_landmarker.task")
ensure_model(MODEL)                                  # download once at startup if missing
app = FastAPI()
app.mount("/static", StaticFiles(directory=BASE / "static"), name="static")


@app.get("/", response_class=HTMLResponse)
async def root():
    return (BASE / "static" / "index.html").read_text(encoding="utf-8")


@app.websocket("/ws")
async def ws(sock: WebSocket):
    await sock.accept()
    # Own tracker per camera stream: its frame-to-frame tracking state belongs to this stream only.
    tracker = await asyncio.to_thread(HandTracker, MODEL)
    slots, states = HandSlots(), {}   # slot ids follow the physical hand, not MediaPipe's list order
    try:
        while True:
            msg = await sock.receive()                    # tolerates text frames, never KeyErrors
            if msg.get("type") == "websocket.disconnect":
                break
            jpeg, out = msg.get("bytes"), []
            if jpeg:
                try:
                    hands, aspect = await asyncio.to_thread(tracker.detect, jpeg)  # never blocks the loop
                    hands = [lm for lm in hands if is_plausible_hand(lm, aspect)]   # drop impossible 'hands'
                    assign = slots.assign([palm_center(to_metric(lm, aspect)) for lm in hands])
                    for sid, di in assign.items():
                        st = states.setdefault(sid, HandState())
                        out.append({"i": sid, **st.update(hands[di], aspect),
                                    "lm": [[round(p[0], 3), round(p[1], 3)] for p in hands[di]]})
                    for sid in [k for k in states if k not in slots.slots]:
                        del states[sid]                   # slot expired -> reset
                except Exception:
                    log.exception("frame failed")
                    out = []
            # ALWAYS reply: the browser sends one frame at a time and waits for this.
            await sock.send_text(json.dumps({"hands": out}))
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        tracker.close()

# Run: uvicorn main:app --port 8000
