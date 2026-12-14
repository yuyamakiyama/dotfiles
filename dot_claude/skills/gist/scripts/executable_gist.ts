#!/usr/bin/env bun
import { appendLog, dataDir } from "../../../hooks/eigo-store.ts";
import { fail, hostOrExit, printJson } from "../../_shared/eigo-cli.ts";

const run = (): void => {
  const [command, ...args] = process.argv.slice(2);
  if (command !== "log" || args.length !== 2 || args[0] !== "--host") {
    return fail("usage: gist.ts log --host <claude|codex>");
  }

  const env = process.env;
  const host = hostOrExit(args, env);
  try {
    appendLog(dataDir(env), {
      time: new Date().toISOString(),
      host,
      session: "",
      kind: "gist",
      typed: "",
      rewrite: "",
      notes: [],
      outcome: "ok",
      ms: 0,
    });
  } catch (error) {
    fail(`could not write the log: ${error instanceof Error ? error.message : String(error)}`);
  }
  printJson({ logged: true });
};

if (import.meta.main) run();
