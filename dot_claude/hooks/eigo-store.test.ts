import { afterAll, describe, expect, test } from "bun:test";
import {
  appendFileSync,
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  addDays,
  appendLog,
  currentFocus,
  dataDir,
  defaultFocus,
  isOff,
  readLog,
  setFocus,
  tagCounts,
  today,
  verifiedHost,
} from "./eigo-store.ts";
import type { Env, Host, LogEntry } from "./eigo-store.ts";

const root = mkdtempSync(join(tmpdir(), "eigo-store-"));
const fresh = (name: string): string => join(root, name);
afterAll(() => rmSync(root, { recursive: true, force: true }));

const entry = (over: Partial<LogEntry>): LogEntry => ({
  time: "2027-01-05T10:00:00.000Z",
  host: "claude",
  session: "sess-1",
  kind: "prompt",
  typed: "add a retry when network is down",
  rewrite: "Add a retry when the network is down.",
  notes: [{ tag: "article", remark: 'add "the"' }],
  outcome: "changed",
  ms: 900,
  ...over,
});

describe("paths, dates, off switch", () => {
  test("dataDir", () => {
    expect(dataDir({ EIGO_DATA_DIR: "/x/y" })).toBe("/x/y");
    expect(dataDir({ EIGO_DATA_DIR: "", HOME: "/h" })).toBe(
      "/h/.local/share/eigo",
    );
  });
  test("today and addDays", () => {
    expect(today({ EIGO_TODAY: "2027-01-05" })).toBe("2027-01-05");
    expect(today({ EIGO_TODAY: "yesterday" })).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(addDays("2027-01-04", 14)).toBe("2027-01-18");
    expect(addDays("2027-01-04", 28)).toBe("2027-02-01");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
  });
  test("isOff: variable or flag file", () => {
    const dir = fresh("off");
    expect(isOff({ EIGO_DATA_DIR: dir })).toBe(false);
    expect(isOff({ EIGO_DATA_DIR: dir, EIGO_OFF: "1" })).toBe(true);
    expect(isOff({ EIGO_DATA_DIR: dir, EIGO_OFF: "0" })).toBe(false);
    expect(isOff({ EIGO_DATA_DIR: dir, EIGO_OFF: "" })).toBe(false);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "off"), "");
    expect(isOff({ EIGO_DATA_DIR: dir })).toBe(true);
  });
});

describe("log", () => {
  test("appendLog writes one line per entry and keeps mode 600", () => {
    const dir = fresh("log-a");
    appendLog(dir, entry({ typed: "line one\nline two here" }));
    const path = join(dir, "log.jsonl");
    expect(statSync(path).mode & 0o777).toBe(0o600);
    chmodSync(path, 0o644);
    appendLog(dir, entry({ host: "codex" }));
    expect(statSync(path).mode & 0o777).toBe(0o600);
    const lines = readFileSync(path, "utf8").split("\n");
    expect(lines.length).toBe(3);
    expect(lines[2]).toBe("");
    expect(JSON.parse(lines[0] ?? "").typed).toBe("line one\nline two here");
  });

  test("readLog returns only the asked host", () => {
    const dir = fresh("log-b");
    appendLog(dir, entry({ typed: "claude text" }));
    appendLog(dir, entry({ host: "codex", typed: "codex text" }));
    expect(readLog(dir, "claude").map((e) => e.typed)).toEqual(["claude text"]);
    expect(readLog(dir, "codex").map((e) => e.typed)).toEqual(["codex text"]);
    expect(readLog(fresh("missing"), "claude")).toEqual([]);
  });

  test("readLog skips damaged lines", () => {
    const dir = fresh("log-c");
    appendLog(dir, entry({ typed: "good one" }));
    const noHost = Object.fromEntries(
      Object.entries(entry({ typed: "no host" })).filter(([key]) => key !== "host"),
    );
    appendFileSync(
      join(dir, "log.jsonl"),
      [
        "not json",
        JSON.stringify(noHost),
        JSON.stringify({ ...entry({ typed: "foreign host" }), host: "gemini" }),
        JSON.stringify({
          ...entry({ typed: "bad notes" }),
          notes: [{ tag: "spelling", remark: "x" }],
        }),
        JSON.stringify({ ...entry({ typed: "extra field" }), extra: true }),
        '{"time":"2027-01-05T10:00:00.000Z","host":"claude","typed":"half li',
      ].join("\n"),
    );
    const all = [...readLog(dir, "claude"), ...readLog(dir, "codex")].map(
      (e) => e.typed,
    );
    expect(all).toEqual(["good one", "extra field"]);
  });

  test("there is no reader without a host", async () => {
    expect(
      Object.keys(await import("./eigo-store.ts"))
        .filter((k) => k.toLowerCase().includes("log"))
        .sort(),
    ).toEqual(["appendLog", "readLog"]);
    expect(readLog.length).toBe(2);
  });

  test("tagCounts counts notes on or after the day", () => {
    const entries = [
      entry({ time: "2027-01-05T10:00:00.000Z" }),
      entry({
        time: "2027-01-06T10:00:00.000Z",
        notes: [
          { tag: "article", remark: "a" },
          { tag: "tense", remark: "b" },
        ],
      }),
      entry({
        time: "2026-12-01T10:00:00.000Z",
        notes: [{ tag: "referent", remark: "c" }],
      }),
    ];
    expect(tagCounts(entries, "2027-01-01")).toEqual({ article: 2, tense: 1 });
  });

  test("readLog exposes enum-only inline tags and preserves the legacy fields", () => {
    const dir = fresh("inline-tags");
    const legacy = entry({ typed: "legacy" });
    const tagged = entry({ typed: "tagged", inlineTags: ["verb-form"] });
    const damaged = entry({ typed: "damaged" });
    appendLog(dir, legacy);
    appendLog(dir, tagged);
    appendFileSync(
      join(dir, "log.jsonl"),
      JSON.stringify({ ...damaged, inlineTags: ["verb-form", "unknown"] }) + "\n",
    );
    expect(readLog(dir, "claude")).toEqual([legacy, tagged, damaged]);
  });

  test("tagCounts adds distinct inline-only tags and counts legacy notes as before", () => {
    const entries = [
      entry({
        inlineTags: ["article", "verb-form", "verb-form"],
        notes: [
          { tag: "article", remark: "first" },
          { tag: "article", remark: "second" },
        ],
      }),
      entry({ outcome: "ok" }),
      entry({ time: "2026-12-01T10:00:00.000Z", inlineTags: ["verb-form"] }),
    ];
    expect(tagCounts(entries, "2027-01-01")).toEqual({ article: 3, "verb-form": 1 });
  });
});

describe("verifiedHost", () => {
  test.each<[string | undefined, Env, Host | undefined]>([
    ["claude", { CLAUDECODE: "1" }, "claude"],
    ["claude", {}, undefined],
    ["claude", { CLAUDECODE: "" }, undefined],
    ["claude", { CLAUDECODE: "1", CODEX_THREAD_ID: "t" }, undefined],
    ["codex", {}, undefined],
    ["codex", { CODEX_THREAD_ID: "t" }, "codex"],
    ["codex", { CODEX_SANDBOX: "seatbelt" }, "codex"],
    ["codex", { CODEX_SANDBOX_NETWORK_DISABLED: "1" }, "codex"],
    ["codex", { CLAUDECODE: "1" }, undefined],
    ["codex", { CLAUDECODE: "1", CODEX_SANDBOX: "seatbelt" }, undefined],
    [
      "codex",
      { CLAUDECODE: "1", CODEX_SANDBOX_NETWORK_DISABLED: "1" },
      undefined,
    ],
    ["gemini", {}, undefined],
    [undefined, { CLAUDECODE: "1" }, undefined],
  ])("%p with %p → %p", (declared, env, expected) => {
    expect(verifiedHost(declared, env)).toBe(expected);
  });
});

describe("focus", () => {
  test("the starting schedule", () => {
    expect(defaultFocus("2027-01-04")).toEqual([
      { from: "2027-01-04", tags: ["referent"] },
      { from: "2027-01-18", tags: ["article", "countability"] },
      { from: "2027-02-01", tags: ["collocation", "preposition"] },
    ]);
  });
  test("currentFocus creates the file once and follows the schedule", () => {
    const dir = fresh("focus-a");
    expect(currentFocus(dir, "2027-01-04")).toEqual(["referent"]);
    expect(currentFocus(dir, "2027-01-20")).toEqual([
      "article",
      "countability",
    ]);
    expect(currentFocus(dir, "2027-02-10")).toEqual([
      "collocation",
      "preposition",
    ]);
    expect(currentFocus(dir, "2027-06-01")).toEqual([
      "collocation",
      "preposition",
    ]);
    const saved = JSON.parse(readFileSync(join(dir, "focus.json"), "utf8"));
    expect(Object.keys(saved)).toEqual(["periods"]);
    expect(
      saved.periods.every((p: object) => Object.keys(p).join() === "from,tags"),
    ).toBe(true);
  });
  test("setFocus adds a period from that day; later scheduled periods still apply", () => {
    const dir = fresh("focus-b");
    currentFocus(dir, "2027-01-04");
    setFocus(dir, "2027-01-10", ["tense"]);
    expect(currentFocus(dir, "2027-01-11")).toEqual(["tense"]);
    expect(currentFocus(dir, "2027-01-18")).toEqual([
      "article",
      "countability",
    ]);
  });
  test("an unreadable focus file gives no focus and is left alone", () => {
    const dir = fresh("focus-c");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "focus.json"), "{broken");
    expect(currentFocus(dir, "2027-01-04")).toEqual([]);
    expect(readFileSync(join(dir, "focus.json"), "utf8")).toBe("{broken");
  });
});
