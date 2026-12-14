import { afterAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  INTERVAL_DAYS,
  applyResult,
  itemId,
  pickItems,
  proposeFocus,
  readState,
  writeState,
} from "./eigo-drill.ts";
import type { Tag } from "./eigo-rewrite.ts";
import type { DrillState } from "./eigo-drill.ts";
import type { LogEntry } from "./eigo-store.ts";

const root = mkdtempSync(join(tmpdir(), "eigo-drill-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const day = "2027-02-01";
const empty: DrillState = { items: {}, lastProposal: "" };
const at = (n: number): string =>
  `2027-01-${String(n).padStart(2, "0")}T10:00:00.000Z`;
const entry = (n: number, over: Partial<LogEntry> = {}): LogEntry => ({
  time: at(n),
  host: "claude",
  session: "s",
  kind: "prompt",
  typed: `please add number ${n} test for the empty list case today`,
  rewrite: `Please add test number ${n} for the empty-list case today.`,
  notes: [{ tag: "word-order", remark: "number after the noun" }],
  outcome: "changed",
  ms: 1,
  ...over,
});

describe("itemId", () => {
  test("stable, 12 hex characters, different per host", () => {
    expect(itemId(entry(1))).toBe(itemId(entry(1)));
    expect(itemId(entry(1))).toMatch(/^[0-9a-f]{12}$/);
    expect(itemId(entry(1))).not.toBe(itemId(entry(1, { host: "codex" })));
  });
});

describe("pickItems", () => {
  const pool = Array.from({ length: 10 }, (_, i) => entry(i + 1));

  test("4 Fix items and 2 Expand items, with no item in both", () => {
    const round = pickItems(pool, empty, [], day);
    expect(round.fix.length).toBe(4);
    expect(round.expand.length).toBe(2);
    expect(
      round.fix
        .map((f) => f.id)
        .filter((id) => round.expand.some((e) => e.id === id)),
    ).toEqual([]);
    expect(Object.keys(round.fix[0] ?? {}).sort()).toEqual([
      "id",
      "notes",
      "rewrite",
      "typed",
    ]);
    expect(Object.keys(round.expand[0] ?? {}).sort()).toEqual(["id", "typed"]);
  });

  test("new items: focus tags first, then newest first", () => {
    const withFocus = [
      ...pool,
      entry(3, {
        typed: "is it possible to see it from the other page now",
        notes: [{ tag: "referent", remark: "Identify the source folder." }],
      }),
    ];
    const round = pickItems(withFocus, empty, ["referent"], day);
    expect(round.fix[0]?.typed).toBe(
      "is it possible to see it from the other page now",
    );
    expect(round.fix[1]?.typed).toBe(entry(10).typed);
  });

  test("due items come first, oldest due first; items due later are left out", () => {
    const state: DrillState = {
      items: {
        [itemId(entry(1))]: { box: 0, due: "2027-01-30", seen: 1, wrong: 1 },
        [itemId(entry(2))]: { box: 0, due: "2027-01-28", seen: 1, wrong: 1 },
        [itemId(entry(10))]: { box: 2, due: "2027-02-05", seen: 2, wrong: 0 },
      },
      lastProposal: "",
    };
    const fix = pickItems(pool, state, [], day).fix.map((f) => f.typed);
    expect(fix.slice(0, 2)).toEqual([entry(2).typed, entry(1).typed]);
    expect(fix).not.toContain(entry(10).typed);
  });

  test("Fix needs a changed entry with both texts; Expand needs a prompt of 8 to 20 words", () => {
    const twentyOneWords = Array.from({ length: 21 }, () => "word").join(" ");
    const mixed = [
      entry(1, { outcome: "ok" }),
      entry(2, { outcome: "dropped" }),
      entry(3, { outcome: "error", rewrite: "" }),
      entry(4, { kind: "polish", typed: "", rewrite: "" }),
      entry(5, {
        kind: "gist",
        typed: "",
        rewrite: "",
        notes: [],
        outcome: "ok",
      }),
      entry(6, { typed: twentyOneWords }),
      entry(7, { kind: "polish" }),
    ];
    const round = pickItems(mixed, empty, [], day);
    expect(round.fix.map((f) => f.typed)).toEqual([
      entry(7).typed,
      twentyOneWords,
    ]);
    expect(round.expand.map((e) => e.typed)).toEqual([
      entry(2).typed,
      entry(1).typed,
    ]);
  });

  test("an empty pool gives an empty round", () => {
    expect(pickItems([], empty, ["referent"], day)).toEqual({
      fix: [],
      expand: [],
    });
  });
});

describe("applyResult", () => {
  test("the intervals", () => {
    expect(INTERVAL_DAYS).toEqual([1, 3, 7, 14, 30]);
  });
  test.each([
    [
      "a new item answered wrong returns tomorrow",
      undefined,
      false,
      { box: 0, due: "2027-02-02", seen: 1, wrong: 1 },
    ],
    [
      "a new item answered right returns in 3 days",
      undefined,
      true,
      { box: 1, due: "2027-02-04", seen: 1, wrong: 0 },
    ],
    [
      "a wrong answer sends a late item back to tomorrow",
      { box: 3, due: day, seen: 4, wrong: 0 },
      false,
      { box: 0, due: "2027-02-02", seen: 5, wrong: 1 },
    ],
    [
      "the last box stays the last box",
      { box: 4, due: day, seen: 6, wrong: 1 },
      true,
      { box: 4, due: "2027-03-03", seen: 7, wrong: 1 },
    ],
  ])("%s", (_name, before, correct, expected) => {
    const state: DrillState = {
      items: before === undefined ? {} : { x: before },
      lastProposal: "2027-01-01",
    };
    const snapshot = JSON.stringify(state);
    const next = applyResult(state, "x", correct, day);
    expect(next.items.x).toEqual(expected);
    expect(next.lastProposal).toBe("2027-01-01");
    expect(JSON.stringify(state)).toBe(snapshot);
  });
});

describe("proposeFocus", () => {
  const tagged = (n: number, tag: "tense" | "article" | "referent"): LogEntry =>
    entry(n, { notes: [{ tag, remark: "x" }] });
  const busy = [
    tagged(1, "referent"),
    tagged(20, "tense"),
    tagged(21, "tense"),
    tagged(22, "tense"),
    tagged(23, "tense"),
    tagged(24, "article"),
    tagged(25, "article"),
    tagged(26, "article"),
    tagged(27, "referent"),
  ];

  test("the two most frequent tags of the last 14 days, most frequent first", () => {
    expect(proposeFocus(busy, ["referent"], empty, day)).toEqual([
      "tense",
      "article",
    ]);
  });
  test.each<[string, readonly LogEntry[], readonly Tag[], DrillState]>([
    ["the same set as the current focus", busy, ["article", "tense"], empty],
    [
      "a proposal was shown less than 7 days ago",
      busy,
      ["referent"],
      { items: {}, lastProposal: "2027-01-28" },
    ],
    [
      "the log is younger than 7 days",
      [tagged(27, "tense"), tagged(28, "tense"), tagged(29, "tense")],
      ["referent"],
      empty,
    ],
    [
      "no tag came up 3 times",
      [tagged(1, "referent"), tagged(20, "tense"), tagged(21, "tense")],
      ["referent"],
      empty,
    ],
    ["an empty log", [], ["referent"], empty],
  ])("nothing when %s", (_name, entries, focus, state) => {
    expect(proposeFocus(entries, focus, state, day)).toBeUndefined();
  });
});

describe("state files", () => {
  test("one pool per host; a missing or broken file is an empty state", () => {
    const dir = join(root, "state");
    expect(readState(dir, "claude")).toEqual(empty);
    writeState(dir, "claude", {
      items: { a: { box: 1, due: day, seen: 1, wrong: 0 } },
      lastProposal: day,
    });
    expect(existsSync(join(dir, "drill-claude.json"))).toBe(true);
    expect(existsSync(join(dir, "drill-codex.json"))).toBe(false);
    expect(readState(dir, "claude").items.a).toEqual({
      box: 1,
      due: day,
      seen: 1,
      wrong: 0,
    });
    expect(readState(dir, "codex")).toEqual(empty);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "drill-codex.json"), "{broken");
    expect(readState(dir, "codex")).toEqual(empty);
  });
});
