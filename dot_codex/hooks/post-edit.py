import json
import os
import re
import subprocess
import sys
from pathlib import Path


def edits(patch):
    sections = re.split(r"^\*\*\* (?:Add|Update|Delete) File: (.+)$", patch, flags=re.M)
    for name, body in zip(sections[1::2], sections[2::2]):
        lines = body.splitlines()
        moved = next((s[12:] for s in lines if s.startswith("*** Move to: ")), name)
        added = "\n".join(s[1:] for s in lines if s.startswith("+"))
        removed = "\n".join(s[1:] for s in lines if s.startswith("-"))
        yield {"file_path": moved, "new_string": added, "old_string": removed}


def main():
    event = json.load(sys.stdin)
    inputs = event["tool_input"]
    changes = [inputs] if "file_path" in inputs else edits(inputs.get("command", ""))
    os.chdir(event.get("cwd") or os.getcwd())
    status = 0
    for change in changes:
        path = Path(change["file_path"])
        if not path.is_file():
            continue
        subprocess.run(["bunx", "prettier", "--write", "--ignore-unknown", "--", str(path.resolve())],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        checker = Path.home() / ".claude/hooks/flag-redundant-comments.ts"
        result = subprocess.run(["bun", checker], text=True,
                                input=json.dumps({"tool_input": change}))
        status = max(status, result.returncode)
    return status


if __name__ == "__main__":
    sys.exit(main())
