#!/usr/bin/env bun
import { isTag, sameText, type Note } from "../../../hooks/eigo-rewrite.ts";
import { addDays, appendLog, currentFocus, dataDir, readLog, tagCounts, today } from "../../../hooks/eigo-store.ts";
import { looksSecret } from "../../../hooks/eigo-text.ts";
import { fail, flagValue, hostOrExit, printJson, readJsonFile } from "../../_shared/eigo-cli.ts";

type Draft = { readonly typed: string; readonly rewrite: string; readonly notes: readonly Note[] };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isDraft = (value: unknown): value is Draft =>
  isRecord(value) &&
  typeof value.typed === "string" && value.typed.trim() !== "" &&
  typeof value.rewrite === "string" &&
  Array.isArray(value.notes) && value.notes.every((note: unknown) =>
    isRecord(note) && isTag(note.tag) && typeof note.remark === "string");

const run = (): void => {
  const [command, ...args] = process.argv.slice(2);
  const env = process.env;
  const host = hostOrExit(args, env);
  const dir = dataDir(env);
  if (command === "stats") {
    const days = 30;
    const day = today(env);
    printJson({
      host,
      days,
      counts: tagCounts(readLog(dir, host), addDays(day, -days)),
      focus: currentFocus(dir, day),
    });
    return;
  }
  if (command !== "log") fail("usage: polish.ts stats|log --host <claude|codex> [--entry <file>]");
  const draft = readJsonFile(flagValue(args, "entry") ?? "");
  if (!isDraft(draft)) return fail("entry file is not a valid polish entry");

  const { typed, rewrite, notes } = draft;
  const safeNotes = notes.filter(({ remark }) => !looksSecret(remark)).map(({ tag, remark }) => ({ tag, remark }));
  const withheld = looksSecret(typed) || looksSecret(rewrite) || safeNotes.length !== notes.length;
  try {
    appendLog(dir, {
      time: new Date().toISOString(),
      host,
      session: (host === "claude" ? env.CLAUDE_CODE_SESSION_ID : env.CODEX_THREAD_ID) ?? "",
      kind: "polish",
      typed: withheld ? "" : typed,
      rewrite: withheld ? "" : rewrite,
      notes: safeNotes,
      outcome: sameText(typed, rewrite) ? "ok" : "changed",
      ms: 0,
    });
  } catch (error) {
    fail(`could not write the log: ${error instanceof Error ? error.message : String(error)}`);
  }
  printJson({ logged: true, text: withheld ? "withheld" : "stored" });
};

if (import.meta.main) run();
