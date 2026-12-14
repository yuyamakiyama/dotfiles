---
name: gist
description: Use when the user asks for a Japanese gist of something long, e.g. "/gist", "gist this", "gist <file>", "日本語で要点だけ". Prints a 3-line Japanese gist of the last long output in this conversation or of a named file, only on request, and logs a count with no text.
---

# gist — three lines of Japanese, on demand

Only when the user asks. This is the one place where the reply is in Japanese; the next reply goes back to English. Never translate the whole document and never write the gist to a file.

## Steps

1. **Target.** A file the user named: read it. Otherwise the last long output in this conversation: the most recent reply or document of about 200 words or more. If neither exists, ask which text they mean.
2. **Print exactly three lines in Japanese and nothing else.** One sentence each: line 1, what it is and its conclusion; line 2, the key decision or change; line 3, what the reader has to do or check next. Keep identifiers, file names, commands and numbers in their original form.
3. **Host.** `<host>` is `claude` when you are Claude Code and `codex` when you are Codex. Never pass the other value.
4. **Count it.** Run `bun ~/.claude/skills/gist/scripts/gist.ts log --host <host>`. It records that a gist was made and stores no text. If a sandbox blocks the write, ask for approval in the usual way; if it is refused, carry on without it.
