"""Runs every browser check in this folder and prints the results.

Needs:  pip install playwright   and   playwright install chromium
Uses a fake camera and a scripted /ws, so no webcam or server is required.
Run:    python tests/browser/run_all.py
"""
import glob, os, subprocess, sys
here = os.path.dirname(os.path.abspath(__file__))
skip = {"harness.py", "run_all.py", "t5_fadehl.py"}            # t5 is a slow performance measurement, run it by hand
bad = 0
for path in sorted(glob.glob(os.path.join(here, "t*.py")), key=lambda p: (len(os.path.basename(p)), p)):
    if os.path.basename(path) in skip: continue
    out = subprocess.run([sys.executable, path], capture_output=True, text=True, timeout=600)
    lines = [l for l in out.stdout.splitlines() if l.strip() and "GET /" not in l]
    print(f"\n=== {os.path.basename(path)} ===")
    print("\n".join(lines))
    if out.returncode != 0 or "Traceback" in out.stderr:
        bad += 1; print("!! script crashed:\n" + out.stderr[-800:])
print("\nAll scripts ran." if not bad else f"\n{bad} script(s) crashed.")
