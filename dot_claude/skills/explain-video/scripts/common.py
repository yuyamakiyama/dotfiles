import json
import os
import sys
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent
CACHE = Path(os.environ.get("EXPLAIN_VIDEO_CACHE") or Path.home() / ".cache" / "explain-video")
MODELS = CACHE / "models"
SETUP_HINT = f"run: bash {SCRIPTS / 'setup.sh'}  then use the interpreter path it prints"


def die(message):
    print(f"error: {message}", file=sys.stderr)
    sys.exit(1)


def require_setup():
    if not (CACHE / ".complete").is_file():
        die(f"setup has not completed; {SETUP_HINT}")
    if Path(sys.prefix).resolve() != (CACHE / "venv").resolve():
        die(f"wrong Python interpreter ({sys.executable}); use {CACHE / 'venv' / 'bin' / 'python'}")
    os.environ["PLAYWRIGHT_BROWSERS_PATH"] = str(CACHE / "browsers")


def workdir_from(path):
    workdir = Path(path).expanduser().resolve()
    return workdir if workdir.is_dir() else die(f"work directory not found: {workdir}")


def read_json(path, hint):
    if not path.is_file():
        die(f"{path} not found; {hint}")
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, UnicodeDecodeError) as error:
        die(f"{path} is not valid JSON: {error}")
