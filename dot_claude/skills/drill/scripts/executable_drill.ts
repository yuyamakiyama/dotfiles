#!/usr/bin/env bun
import { applyResult, itemId, pickItems, proposeFocus, readState, writeState } from "../../../hooks/eigo-drill.ts";
import { isTag } from "../../../hooks/eigo-rewrite.ts";
import { currentFocus, dataDir, readLog, setFocus, today } from "../../../hooks/eigo-store.ts";
import { fail, flagValue, hostOrExit, printJson, readJsonFile } from "../../_shared/eigo-cli.ts";

type Result = { readonly id: string; readonly correct: boolean };
type Results = { readonly results: readonly Result[]; readonly proposalShown: boolean };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isResults = (value: unknown): value is Results =>
  isRecord(value) && typeof value.proposalShown === "boolean" &&
  Array.isArray(value.results) && value.results.every((result: unknown) =>
    isRecord(result) && typeof result.id === "string" && typeof result.correct === "boolean");

const run = (): void => {
  const [command, ...args] = process.argv.slice(2);
  const env = process.env;
  const host = hostOrExit(args, env);
  const day = today(env);
  const dir = dataDir(env);
  if (command === "focus") {
    const tags = flagValue(args, "tags")?.split(",") ?? [];
    if (!tags.length || tags.length > 2 || !tags.every(isTag)) {
      return fail("give one or two tags from the fixed list");
    }
    setFocus(dir, day, tags);
    printJson({ focus: tags, from: day });
    return;
  }
  if (command !== "next" && command !== "record") {
    return fail("usage: drill.ts next|record|focus --host <claude|codex> [--results <file>] [--tags <tag>[,<tag>]]");
  }

  const entries = readLog(dir, host);
  const state = readState(dir, host);
  if (command === "next") {
    const focus = currentFocus(dir, day);
    printJson({
      host,
      day,
      ...pickItems(entries, state, focus, day),
      focus,
      proposal: proposeFocus(entries, focus, state, day) ?? null,
    });
    return;
  }

  const payload = readJsonFile(flagValue(args, "results") ?? "");
  if (!isResults(payload)) return fail("results file is not valid");
  const ids = new Set(entries.map(itemId));
  if (payload.results.some(({ id }) => !ids.has(id))) return fail("unknown item id");
  const updated = payload.results.reduce((previous, { id, correct }) => applyResult(previous, id, correct, day), state);
  const next = payload.proposalShown ? { ...updated, lastProposal: day } : updated;
  writeState(dir, host, next);
  const due = Object.values(next.items).map((item) => item.due).sort();
  printJson({ recorded: payload.results.length, nextDue: due[0] ?? "" });
};

if (import.meta.main) run();
