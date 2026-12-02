"""Render a Claude-style Codex footer over stdio MCP."""

import json
import math
import os
import re
import subprocess
import sys
import time
from functools import lru_cache


SERVER = "codex-statusline"
URI = f"ui://{SERVER}/footer"
STATE_KEY = "com.openai/codex-statusline-state"
TOOL = {
    "name": "statusline",
    "title": "Claude-style status line",
    "description": "Show Git state, model, context, and usage in the Codex footer.",
    "inputSchema": {"type": "object", "properties": {}},
    "_meta": {
        "openai/ui": {"entrypoints": [{"type": "statusline", "resourceUri": URI}]}
    },
}

GIT_TIMEOUT = 0.3
GIT_CACHE_SECONDS = 5
GIT_ENV = {
    **os.environ,
    "LC_ALL": "C",
    "GIT_ALLOW_PROTOCOL": "",
    "GIT_NO_LAZY_FETCH": "1",
    "GIT_TRACE2": "0",
    "GIT_TRACE2_EVENT": "0",
    "GIT_TRACE2_PERF": "0",
    "GIT_TERMINAL_PROMPT": "0",
}
for variable in (
    "GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE",
    "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE",
    *(key for key in os.environ if key.startswith("GIT_TRACE_") or key == "GIT_TRACE"),
):
    GIT_ENV.pop(variable, None)

CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f\ud800-\udfff]")


def mapping(value):
    return value if isinstance(value, dict) else {}


def nonnegative_number(value):
    if type(value) is int and 0 <= value < 2**64:
        return value
    if type(value) is float and math.isfinite(value) and value >= 0:
        return value
    return None


def token_count(value):
    return value if type(value) is int and 0 <= value < 2**64 else None


def format_tokens(value):
    if value >= 999_950:
        return f"{value / 1_000_000:.1f}".removesuffix(".0") + "M"
    if value >= 1000:
        return f"{value / 1000:.1f}".removesuffix(".0") + "k"
    return str(value)


def styled(value, color="primary", *, max_bytes=1024, max_chars=None):
    if max_chars is not None and len(value) > max_chars:
        start = (max_chars - 1) * 2 // 3
        end = max_chars - start - 1
        value = f"{value[:start]}…{value[-end:]}"
    text = CONTROL.sub(" ", value[:max_bytes])
    clipped = text.encode("utf-8")[:max_bytes].decode("utf-8", errors="ignore")
    return {
        "type": "text",
        "props": {"color": color, "weight": "bold"},
        "children": [clipped],
    }


def label(prefix, value, color="primary", *, max_chars=None):
    if not isinstance(value, str) or not value:
        return None
    return styled(f"{prefix}{value}", color, max_chars=max_chars)


def percentage(prefix, value, color="primary"):
    amount = nonnegative_number(value)
    return styled(f"{prefix}{amount:.1f}%", color) if amount is not None else None


def tokens(prefix, value):
    amount = token_count(value)
    return styled(f"{prefix}{format_tokens(amount)}") if amount is not None else None


def joined(parts, separator):
    result = []
    for part in parts:
        if part is not None:
            if result:
                result.append(separator)
            result.append(part)
    return result


def git(cwd, deadline, *args, valid_codes=(0,), options=()):
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        return None
    try:
        result = subprocess.run(
            ["git", "--no-optional-locks", "--no-pager", "-c", "core.fsmonitor=false", *options,
             "-C", cwd, *args],
            env=GIT_ENV,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            encoding="utf-8",
            errors="replace",
            timeout=remaining,
        )
    except (OSError, ValueError, subprocess.TimeoutExpired):
        return None
    return result.stdout if result.returncode in valid_codes else None


def git_changes(cwd, deadline):
    keys = git(
        cwd, deadline, "config", "--null", "--name-only", "--get-regexp",
        r"^filter\..*\.(clean|process|required)$", valid_codes=(0, 1),
    )
    if keys is None:
        return None

    options = [
        option
        for key in sorted(set(keys.rstrip("\0").split("\0")) - {""})
        for option in ("-c", f"{key}={'false' if key.endswith('.required') else ''}")
    ]
    diff_args = (
        "diff", "--shortstat", "--no-ext-diff", "--no-textconv", "--ignore-submodules=dirty",
    )
    unstaged = git(cwd, deadline, *diff_args, "--", options=options)
    staged = git(cwd, deadline, *diff_args, "--cached", "--", options=options)
    if unstaged is None or staged is None:
        return None

    stats = f"{unstaged}\n{staged}"
    insertions = sum(int(value) for value in re.findall(r"(\d+) insertions?", stats))
    deletions = sum(int(value) for value in re.findall(r"(\d+) deletions?", stats))
    return f"(+{insertions},-{deletions})"


@lru_cache(maxsize=64)
def git_summary(cwd, _period):
    deadline = time.monotonic() + GIT_TIMEOUT
    output = git(
        cwd, deadline, "rev-parse", "--path-format=absolute",
        "--is-inside-work-tree", "--git-dir", "--git-common-dir", "--abbrev-ref", "HEAD",
        valid_codes=(0, 128),
    )
    parts = output.splitlines() if output else []
    if len(parts) != 4 or parts[0] != "true":
        return []

    _, git_dir, common_dir, branch = parts
    linked_prefix = os.path.join(common_dir, "worktrees", "")
    worktree = git_dir[len(linked_prefix):] if git_dir.startswith(linked_prefix) else "main"

    if branch == "HEAD":
        symbolic = git(cwd, deadline, "symbolic-ref", "--short", "HEAD")
        if symbolic:
            branch = symbolic.strip()
        else:
            short = git(cwd, deadline, "rev-parse", "--short", "HEAD")
            branch = f"({short.strip()})" if short else None

    return joined(
        [
            label("\U00016830 ", worktree, "#00FFFF", max_chars=11),
            label("⎇ ", branch, "red", max_chars=22),
            label("", git_changes(cwd, deadline), "green"),
        ],
        " ",
    )


def rate_limit_fields(account):
    limits = account.get("rate_limits")
    if not isinstance(limits, list):
        return []
    limits = [limit for limit in limits if isinstance(limit, dict)]
    general = next((limit for limit in limits if limit.get("limit_id") == "codex"), None)
    if general is None and len(limits) == 1 and not limits[0].get("limit_name"):
        general = limits[0]

    def window(limit, minutes):
        for key in ("primary_limit", "secondary_limit"):
            value = mapping(limit.get(key))
            if value.get("window_minutes") == minutes:
                return value.get("used_percent")
        return None

    fields = []
    if general is not None:
        fields.extend([
            percentage("5h ", window(general, 300), "#FFFFFF"),
            percentage("Week ", window(general, 10_080)),
        ])

    for limit in limits:
        name = limit.get("limit_name")
        if limit is general or not isinstance(name, str) or not name.strip():
            continue
        if weekly := percentage(f"{name[:16]} ", window(limit, 10_080)):
            fields.append(weekly)
            break
    return fields


def render(state):
    thread = mapping(state.get("thread"))
    workspace = mapping(thread.get("workspace"))
    cwd = workspace.get("cwd")
    directory = None
    if isinstance(cwd, str) and os.path.isabs(cwd):
        prefix = "cwd: " if len(cwd) <= 73 else ""
        directory = styled(f"{prefix}{cwd}", "yellow", max_bytes=4101)

    git_parts = git_summary(cwd, time.monotonic() // GIT_CACHE_SECONDS) if directory else []
    git_group = {"type": "text", "children": git_parts} if git_parts else None

    model = mapping(thread.get("model"))
    usage = mapping(thread.get("usage"))
    context = mapping(usage.get("context"))
    cost = nonnegative_number(mapping(usage.get("cost")).get("total_cost_usd"))
    total = mapping(usage.get("total"))
    input_tokens = token_count(total.get("total_input_tokens"))
    output_tokens = token_count(total.get("output_tokens"))
    total_tokens = None
    if input_tokens is not None and output_tokens is not None:
        total_tokens = input_tokens + output_tokens

    model_group = joined([
        label("", model.get("display_name"), max_chars=17),
        label("", model.get("reasoning_level"), max_chars=8),
    ], " ")
    models = joined([
        git_group,
        {"type": "text", "children": model_group} if model_group else None,
        styled(f"~${cost:.2f}") if cost is not None else None,
    ], " | ")

    context_tokens = token_count(context.get("used_tokens"))
    context_percent = nonnegative_number(context.get("used_percentage"))
    context_label = None
    if context_tokens is not None:
        context_label = f"Ctx {format_tokens(context_tokens)}"
        if context_percent is not None:
            context_label += f" ({context_percent:.1f}%)"
    elif context_percent is not None:
        context_label = f"Ctx {context_percent:.1f}%"

    usage_fields = joined([
        label("", context_label),
        tokens("Total ", total_tokens),
        *rate_limit_fields(mapping(state.get("account"))),
    ], " | ")
    permissions = mapping(thread.get("permissions"))
    details = joined([
        label("", permissions.get("display_name"), "status-mode"),
        label("", thread.get("name"), "status-thread"),
    ], " | ")

    rows = ([directory] if directory else [], models, usage_fields, details)
    visible_rows = [row for row in rows if row][:3]
    children = []
    for row in visible_rows:
        if children:
            children.append("\n")
        children.extend(row)
    return {"type": "text", "children": children} if children else None


def respond(method, params):
    if method == "initialize":
        return {
            "protocolVersion": "2025-06-18",
            "capabilities": {"tools": {}, "resources": {}},
            "serverInfo": {"name": SERVER, "version": "1.0"},
        }
    if method == "ping":
        return {}
    if method == "tools/list":
        return {"tools": [TOOL]}
    if method == "tools/call":
        if params.get("name") != TOOL["name"]:
            raise ValueError("Unknown tool name")
        return {"content": [{"type": "text", "text": f"The statusline resource is {URI}."}]}
    if method == "resources/list":
        return {"resources": [{"name": "footer", "uri": URI, "mimeType": "application/json"}]}
    if method == "resources/templates/list":
        return {"resourceTemplates": []}
    if method == "resources/read":
        if params.get("uri") != URI:
            raise ValueError("Unknown resource URI")
        state = mapping(mapping(params.get("_meta")).get(STATE_KEY))
        return {"contents": [{
            "uri": URI,
            "mimeType": "application/json",
            "text": json.dumps(render(state), ensure_ascii=False),
        }]}
    raise KeyError(method)


def main():
    for line in sys.stdin.buffer:
        reply = {"jsonrpc": "2.0", "id": None}
        try:
            request = json.loads(line)
            if not isinstance(request, dict) or not isinstance(request.get("method"), str):
                reply["error"] = {"code": -32600, "message": "Invalid request"}
            elif "id" not in request:
                continue
            else:
                reply["id"] = request["id"]
                reply["result"] = respond(request["method"], request.get("params", {}))
        except (json.JSONDecodeError, UnicodeDecodeError):
            reply["error"] = {"code": -32700, "message": "Parse error"}
        except KeyError:
            reply["error"] = {"code": -32601, "message": "Method not found"}
        except (TypeError, ValueError, AttributeError):
            reply["error"] = {"code": -32602, "message": "Invalid parameters"}
        print(json.dumps(reply), flush=True)


if __name__ == "__main__":
    main()
