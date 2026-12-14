import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type Stub = {
  readonly path: string;
  readonly argv: string;
  readonly stdin: string;
  readonly nested: string;
  readonly cwd: string;
  readonly done: string;
};

const stubScript = [
  "#!/bin/sh",
  "dir=\"$(dirname \"$0\")\"",
  "printf '%s\\n' \"$@\" > \"$dir/argv\"",
  "cat > \"$dir/stdin\"",
  "printf '%s' \"${EIGO_NESTED-}\" > \"$dir/nested\"",
  "pwd -P > \"$dir/cwd\"",
  "out=\"\"",
  "while [ $# -gt 0 ]; do",
  "  if [ \"$1\" = \"-o\" ]; then out=\"$2\"; fi",
  "  shift",
  "done",
  "sleep SLEEP",
  "if [ -n \"$out\" ]; then cat \"$dir/reply\" > \"$out\"; else cat \"$dir/reply\"; fi",
  "touch \"$dir/done\"",
  "exit CODE",
  "",
].join("\n");

export const makeStub = (
  dir: string,
  behaviour: { readonly reply?: string; readonly exitCode?: number; readonly sleepSeconds?: number },
): Stub => {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "stub");
  writeFileSync(join(dir, "reply"), behaviour.reply ?? "");
  writeFileSync(path, stubScript
    .replace("SLEEP", String(behaviour.sleepSeconds ?? 0))
    .replace("CODE", String(behaviour.exitCode ?? 0)), { mode: 0o755 });
  return {
    path,
    argv: join(dir, "argv"),
    stdin: join(dir, "stdin"),
    nested: join(dir, "nested"),
    cwd: join(dir, "cwd"),
    done: join(dir, "done"),
  };
};
