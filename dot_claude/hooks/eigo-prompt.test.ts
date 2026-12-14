import { afterAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addDays, appendLog, today, type LogEntry } from "./eigo-store.ts";
import { makeStub } from "./eigo-testing.ts";

const script = join(import.meta.dir, "eigo-prompt.ts");
const root = mkdtempSync(join(tmpdir(), "eigo-prompt-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const fence = "```";
const typed = "can you explain why the nightly job take so long to finish";
const correction = {
  rewrite: "Can you explain why the nightly job takes so long to finish?",
  notes: [{ tag: "verb-form", remark: 'use "takes" with a singular subject' }],
};
const good = JSON.stringify(correction);
const assessment = { naturalness: "fair", tone: "direct", errorCount: 1 };
const shown =
  'Can you explain why the nightly job takes so long to finish?\n· [verb-form] use "takes" with a singular subject';

const setup = (
  name: string,
  behaviour: { reply?: string; exitCode?: number },
) => {
  const dir = join(root, `${name}-${crypto.randomUUID().slice(0, 8)}`);
  const data = join(dir, "data");
  const stub = makeStub(join(dir, "stub"), behaviour);
  const hook = async (
    args: readonly string[],
    input: unknown,
    env: Record<string, string> = {},
  ) => {
    const proc = Bun.spawn(["bun", script, ...args], {
      stdin: new Blob([
        typeof input === "string" ? input : JSON.stringify(input),
      ]),
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...process.env,
        HOME: join(dir, "home"),
        EIGO_DATA_DIR: data,
        EIGO_MODEL_STUB: stub.path,
        EIGO_TODAY: "2027-01-05",
        CLAUDE_CODE_ENTRYPOINT: "cli",
        EIGO_OFF: "",
        EIGO_NESTED: "",
        ...env,
      },
    });
    const stdout = await new Response(proc.stdout).text();
    const stderr = await new Response(proc.stderr).text();
    return { stdout, stderr, exitCode: await proc.exited };
  };
  const log = () =>
    existsSync(join(data, "log.jsonl"))
      ? readFileSync(join(data, "log.jsonl"), "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line))
      : [];
  return { data, stub, hook, log, called: () => existsSync(stub.argv) };
};
const input = (prompt: string, more: Record<string, unknown> = {}) => ({
  session_id: "sess-1",
  cwd: "/tmp",
  prompt,
  ...more,
});
const silent = { stdout: "", stderr: "", exitCode: 0 };

describe("shows and logs", () => {
  test("a changed rewrite is shown and logged", async () => {
    const t = setup("changed", { reply: good });
    const result = await t.hook(["claude"], input(typed));
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ systemMessage: shown });
    expect(
      readFileSync(t.stub.argv, "utf8").startsWith(
        "-p\n--safe-mode\n--tools\n\n--model\nhaiku\n--no-session-persistence\n",
      ),
    ).toBe(true);
    const [entry] = t.log();
    expect(t.log().length).toBe(1);
    expect(entry).toMatchObject({
      host: "claude",
      session: "sess-1",
      kind: "prompt",
      typed,
      rewrite: "Can you explain why the nightly job takes so long to finish?",
      outcome: "changed",
    });
    expect(entry.notes).toEqual([
      { tag: "verb-form", remark: 'use "takes" with a singular subject' },
    ]);
    expect(typeof entry.ms).toBe("number");
    expect(Number.isNaN(Date.parse(entry.time))).toBe(false);
    expect(Object.keys(entry).sort()).toEqual([
      "host",
      "kind",
      "ms",
      "notes",
      "outcome",
      "rewrite",
      "session",
      "time",
      "typed",
    ]);
  });

  test("a rewrite with no notes is shown alone", async () => {
    const t = setup("alone", {
      reply: "Can you explain why the nightly job takes so long to finish?",
    });
    const result = await t.hook(["claude"], input(typed));
    expect(JSON.parse(result.stdout)).toEqual({
      systemMessage:
        "Can you explain why the nightly job takes so long to finish?",
    });
  });

  test("codex: same display, codex flags, host logged as codex", async () => {
    const t = setup("codex", { reply: good });
    const result = await t.hook(["codex"], input(typed), {
      CLAUDE_CODE_ENTRYPOINT: "",
    });
    expect(JSON.parse(result.stdout)).toEqual({ systemMessage: shown });
    expect(
      readFileSync(t.stub.argv, "utf8").startsWith("exec\n--ephemeral\n"),
    ).toBe(true);
    expect(t.log()[0].host).toBe("codex");
  });

  test("shows a marked rewrite with previous same-host frequency and logs the plain correction", async () => {
    const secret = ["gh", "p_", "a1B2c3D4".repeat(4)].join("");
    const t = setup("assessed", {
      reply: JSON.stringify({
        ...correction,
        assessment,
        changes: [
          { text: "takes", tag: "verb-form" },
          { text: secret, tag: "article" },
        ],
      }),
    });
    const day = today({});
    const now = Date.now();
    const hour = 60 * 60 * 1000;
    const prior: LogEntry = {
      host: "codex",
      kind: "polish",
      time: new Date(now - hour).toISOString(),
      session: "previous",
      typed: "HISTORY_SENTINEL_TYPED",
      rewrite: "HISTORY_SENTINEL_REWRITE",
      notes: [{ tag: "verb-form", remark: "HISTORY_SENTINEL_NOTE" }],
      outcome: "changed",
      ms: 0,
    };
    appendLog(t.data, prior);
    appendLog(t.data, { ...prior, time: addDays(day, -30) + "T00:00:00.000Z" });
    appendLog(t.data, { ...prior, time: addDays(day, -31) + "T23:59:59.999Z" });
    appendLog(t.data, { ...prior, host: "claude" });
    appendLog(t.data, { ...prior, outcome: "dropped" });
    appendLog(t.data, { ...prior, outcome: "ok" });
    appendLog(t.data, { ...prior, outcome: "error" });
    appendLog(t.data, { ...prior, time: new Date(now - 11 * hour).toISOString().replace("Z", "-12:00") });

    const { stdout, stderr, exitCode } = await t.hook(["codex"], input(typed), { EIGO_TODAY: day });
    expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
    const output = JSON.parse(stdout);
    expect(Object.keys(output)).toEqual(["systemMessage"]);
    expect(output.systemMessage.split("\n")[0]).toBe(
      "Quick assessment · Naturalness: Fair · Tone: direct · Errors: 1 · verb-form: 2 in 30 days",
    );
    expect(output.systemMessage).toContain(
      "Can you explain why the nightly job **takes** [verb-form] so long to finish?",
    );
    expect(stdout).not.toContain(secret);
    const sidecarInput = readFileSync(t.stub.stdin, "utf8");
    expect(sidecarInput).not.toContain("HISTORY_SENTINEL");
    expect(sidecarInput).not.toContain("verb-form: 2 in 30 days");
    expect(t.log().at(-1)).toEqual({
      ...correction,
      time: expect.any(String),
      host: "codex",
      session: "sess-1",
      kind: "prompt",
      typed,
      ms: expect.any(Number),
      outcome: "changed",
    });
  });

  test("a later prompt counts a tag that was previously shown only inline", async () => {
    const t = setup("inline-history", {
      reply: JSON.stringify({
        ...correction,
        notes: [],
        assessment,
        changes: [
          { text: "takes", tag: "verb-form" },
          { text: "take", tag: "article" },
        ],
      }),
    });
    const env = { EIGO_TODAY: today({}) };
    const first = await t.hook(["claude"], input(typed), env);
    expect(JSON.parse(first.stdout).systemMessage).toContain("verb-form: 0 in 30 days");
    expect(t.log()[0]).toEqual({
      time: expect.any(String),
      host: "claude",
      session: "sess-1",
      kind: "prompt",
      typed,
      rewrite: correction.rewrite,
      notes: [],
      inlineTags: ["verb-form"],
      outcome: "changed",
      ms: expect.any(Number),
    });

    const second = await t.hook(["claude"], input(typed), env);
    expect(JSON.parse(second.stdout).systemMessage).toContain("verb-form: 1 in 30 days");
    expect(t.log()).toHaveLength(2);
  });

  test("the focus patterns lead the instruction and focus.json is created", async () => {
    const t = setup("focus", { reply: good });
    await t.hook(["claude"], input(typed));
    expect(readFileSync(t.stub.argv, "utf8")).toContain(
      "Focus patterns: referent. Look for these first.",
    );
    expect(existsSync(join(t.data, "focus.json"))).toBe(true);
  });
});

describe("silent but logged", () => {
  test.each([
    [
      "ok when the rewrite equals the typed text even with assessment metadata",
      {
        reply: JSON.stringify({
          rewrite:
            "Can you explain why the nightly job take so long to finish?",
          notes: [],
          assessment,
          changes: [{ text: "take", tag: "verb-form" }],
        }),
      },
      "ok",
    ],
    [
      "dropped when a question becomes a command even with assessment metadata",
      {
        reply: JSON.stringify({
          rewrite: "Explain why the nightly job takes so long to finish.",
          notes: [],
          assessment,
          changes: [{ text: "takes", tag: "verb-form" }],
        }),
      },
      "dropped",
    ],
    ["error when the model call fails", { reply: good, exitCode: 1 }, "error"],
    ["logs an error for an unparseable reply", { reply: "{}" }, "error"],
  ])("%s", async (name, behaviour, outcome) => {
    const t = setup(`quiet-${outcome}-${name.length}`, behaviour);
    expect(await t.hook(["claude"], input(typed))).toEqual(silent);
    expect(t.log().map((e) => e.outcome)).toEqual([outcome]);
    expect(t.log()[0].typed).toBe(typed);
    expect(t.log()[0]).not.toHaveProperty("inlineTags");
  });

  test("an invalid session id is logged as empty", async () => {
    const t = setup("session", { reply: good });
    await t.hook(["claude"], input(typed, { session_id: "../x" }));
    expect(t.log()[0].session).toBe("");
  });
});

describe("skips: silent, no log, no model call", () => {
  const secret = ["gh", "p_", "a1B2c3D4".repeat(5)].join("");
  test.each([
    ["a short prompt", input("fix the failing test")],
    [
      "a command",
      input("/quiz me on this change and keep the questions short please"),
    ],
    [
      "a skill call",
      input("$polish this message for the channel before I send it please"),
    ],
    [
      "generated text",
      input(
        "You are execution-only. Design decisions are forbidden for you in this task.",
      ),
    ],
    [
      "a secret",
      input(`please use ${secret} when you call the test server for me`),
    ],
    [
      "Japanese text",
      input(
        "このテストが落ちる理由を教えてください please explain it in simple words for me",
      ),
    ],
    [
      "over 150 words",
      input(Array.from({ length: 151 }, () => "word").join(" ")),
    ],
    [
      "skips a prompt that carries agent_id",
      input(typed, { agent_id: "agent-1" }),
    ],
    ["malformed input", "not json"],
    ["a missing prompt", { session_id: "sess-1" }],
  ])("%s", async (name, payload) => {
    const t = setup(`skip-${name.length}-${name.slice(0, 6).trim()}`, {
      reply: good,
    });
    expect(await t.hook(["claude"], payload)).toEqual(silent);
    expect(t.log()).toEqual([]);
    expect(t.called()).toBe(false);
  });

  test.each([
    [
      "skips a headless session",
      ["claude"],
      { CLAUDE_CODE_ENTRYPOINT: "sdk-cli" },
    ],
    ["the off variable", ["claude"], { EIGO_OFF: "1" }],
    ["the nested guard", ["claude"], { EIGO_NESTED: "1" }],
    ["an unknown host", ["gemini"], {}],
    ["no host argument", [], {}],
  ])("%s", async (name, args, env) => {
    const t = setup(`env-${name.length}`, { reply: good });
    expect(await t.hook(args, input(typed), env)).toEqual(silent);
    expect(t.log()).toEqual([]);
    expect(t.called()).toBe(false);
  });

  test("the off flag file", async () => {
    const t = setup("flag", { reply: good });
    mkdirSync(t.data, { recursive: true });
    writeFileSync(join(t.data, "off"), "");
    expect(await t.hook(["claude"], input(typed))).toEqual(silent);
    expect(t.called()).toBe(false);
  });
});

describe("privacy and output", () => {
  test("coaches both unmarked Codex paragraphs after sanitization", async () => {
    const eligibleText = `${typed} please tell me if the checks use [code] from [link]`;
    const rewrite = "Can you explain why the nightly job takes so long to finish? Please tell me whether the checks use [code] from [link].";
    const t = setup("multiline-codex", { reply: JSON.stringify({ rewrite, notes: [] }) });
    const prompt = `${typed}\n\nplease tell me if the checks use \`SENTINEL_CODE\` from https://example.com/SENTINEL_URL\n> SENTINEL_QUOTE`;
    const result = await t.hook(["codex"], input(prompt));
    expect(result.stdout).toBe(JSON.stringify({ systemMessage: rewrite }));
    const sent = readFileSync(t.stub.stdin, "utf8");
    expect(sent).toContain(eligibleText);
    expect(sent).not.toContain("SENTINEL");
    expect(t.log()).toMatchObject([{ host: "codex", typed: eligibleText, rewrite, outcome: "changed" }]);
  });

  test.each(["claude", "codex"])(
    "only typed text reaches the model and the log (%s)",
    async (host) => {
      const t = setup(`typed-only-${host}`, { reply: good });
      const prompt = `${typed} <pasted_content id="p1">\nSENTINEL_PASTE\n</pasted_content id="p1"> and keep it short\n${fence}\nSENTINEL_FENCE\n${fence}\n> SENTINEL_QUOTE\nsee https://example.com/SENTINEL_URL`;
      const result = await t.hook([host], input(prompt), {
        CLAUDE_CODE_ENTRYPOINT: "",
      });
      const sent = `${readFileSync(t.stub.argv, "utf8")}${readFileSync(t.stub.stdin, "utf8")}`;
      const stored = readFileSync(join(t.data, "log.jsonl"), "utf8");
      expect(`${sent}${stored}${result.stdout}`).not.toContain("SENTINEL");
      expect(sent).toContain(`${typed} and keep it short`);
      expect(stored).toContain(`${typed} and keep it short`);
    },
  );

  test("sanitizes inline code and URLs in a single-line Codex prompt", async () => {
    const t = setup("typed-only-codex", { reply: good });
    const prompt = `${typed} if \`SENTINEL_CODE\` is documented at https://example.com/SENTINEL_URL`;
    const result = await t.hook(["codex"], input(prompt));
    const sent = readFileSync(t.stub.stdin, "utf8");
    const stored = readFileSync(join(t.data, "log.jsonl"), "utf8");
    expect(sent).toContain(`${typed} if [code] is documented at [link]`);
    expect(t.log()).toMatchObject([
      { host: "codex", typed: `${typed} if [code] is documented at [link]` },
    ]);
    expect(`${sent}${stored}${result.stdout}`).not.toContain("SENTINEL");
  });

  test.each([
    ["authorization header", ["Authorization: ", "Bearer ", "synthetic-example"].join("")],
    ["database assignment", ["DB_", "PASSWORD", "=synthetic-example"].join("")],
  ])("a prompt with %s is skipped without calling the sidecar", async (name, secret) => {
    const t = setup(name, { reply: good });
    expect(await t.hook(["claude"], input(`${typed} ${secret}`))).toEqual(silent);
    expect(t.called()).toBe(false);
    expect(t.log()).toEqual([]);
  });

  test("a secret-looking rewrite is neither logged nor displayed", async () => {
    const secret = ["gh", "p_", "a1B2c3D4".repeat(4)].join("");
    const t = setup("secret-rewrite", {
      reply: JSON.stringify({ rewrite: `Can you check the nightly job with ${secret}?`, notes: [] }),
    });
    expect(await t.hook(["claude"], input(typed))).toEqual(silent);
    expect(t.log()).toMatchObject([{ rewrite: "", outcome: "dropped" }]);
    expect(JSON.stringify(t.log())).not.toContain(secret);
  });

  test("a secret-looking assessment tone is withheld while the safe correction is shown", async () => {
    const tone = ["s", "k-", "abcde".repeat(4)].join("");
    const t = setup("secret-assessment", {
      reply: JSON.stringify({ ...correction, assessment: { ...assessment, tone } }),
    });
    const output = await t.hook(["claude"], input(typed));
    expect(JSON.parse(output.stdout)).toEqual({ systemMessage: shown });
    expect(JSON.stringify(t.log())).not.toContain(tone);
  });

  test("secret-looking notes are filtered before logging and display", async () => {
    const secret = ["gh", "p_", "a1B2c3D4".repeat(4)].join("");
    const t = setup("secret-remark", {
      reply: JSON.stringify({
        rewrite: "Can you explain why the nightly job takes so long to finish?",
        notes: [{ tag: "referent", remark: secret }, { tag: "verb-form", remark: "Use takes." }],
      }),
    });
    const output = await t.hook(["claude"], input(typed));
    expect(JSON.parse(output.stdout).systemMessage).toContain("Use takes.");
    expect(output.stdout).not.toContain(secret);
    expect(t.log()[0]?.notes).toEqual([{ tag: "verb-form", remark: "Use takes." }]);
  });

  test("output discipline", async () => {
    const cases: readonly [
      string,
      { reply?: string; exitCode?: number },
      unknown,
    ][] = [
      ["d-changed", { reply: good }, input(typed)],
      ["d-error", { reply: good, exitCode: 1 }, input(typed)],
      [
        "d-garbage",
        { reply: "\u001b[31m{{{ not json at all\u0007" },
        input(typed),
      ],
      ["d-short", { reply: good }, input("fix it")],
      ["d-bad", { reply: good }, "not json"],
    ];
    const results = await Promise.all(
      cases.map(([name, behaviour, payload]) =>
        setup(name, behaviour).hook(["codex"], payload, {
          CLAUDE_CODE_ENTRYPOINT: "",
        }),
      ),
    );
    expect(results.map(({ exitCode, stderr, stdout }) => ({
      exitCode,
      stderr,
      keys: stdout === "" ? [] : Object.keys(JSON.parse(stdout)),
    }))).toEqual([
      { exitCode: 0, stderr: "", keys: ["systemMessage"] },
      { exitCode: 0, stderr: "", keys: [] },
      { exitCode: 0, stderr: "", keys: [] },
      { exitCode: 0, stderr: "", keys: [] },
      { exitCode: 0, stderr: "", keys: [] },
    ]);
  });
});
