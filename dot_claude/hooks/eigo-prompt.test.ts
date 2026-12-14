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
import { makeStub } from "./eigo-testing.ts";

const script = join(import.meta.dir, "eigo-prompt.ts");
const root = mkdtempSync(join(tmpdir(), "eigo-prompt-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const fence = "```";
const typed = "can you explain why the nightly job take so long to finish";
const good = JSON.stringify({
  rewrite: "Can you explain why the nightly job takes so long to finish?",
  notes: [{ tag: "verb-form", remark: 'use "takes" with a singular subject' }],
});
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
      "ok when the rewrite equals the typed text",
      {
        reply: JSON.stringify({
          rewrite:
            "Can you explain why the nightly job take so long to finish?",
          notes: [],
        }),
      },
      "ok",
    ],
    [
      "dropped when a question becomes a command",
      {
        reply: JSON.stringify({
          rewrite: "Explain why the nightly job takes so long to finish.",
          notes: [],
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
  test("only typed text from a multiline Claude prompt reaches the model and the log", async () => {
    const t = setup("typed-only-claude", { reply: good });
    const prompt = `${typed} <pasted_content id="p1">\nSENTINEL_PASTE\n</pasted_content id="p1"> and keep it short\n${fence}\nSENTINEL_FENCE\n${fence}\n> SENTINEL_QUOTE\nsee https://example.com/SENTINEL_URL`;
    const result = await t.hook(["claude"], input(prompt));
    const sent = readFileSync(t.stub.argv, "utf8");
    const stored = readFileSync(join(t.data, "log.jsonl"), "utf8");
    expect(`${sent}${stored}${result.stdout}`).not.toContain("SENTINEL");
    expect(sent).toContain(`${typed} and keep it short`);
    expect(stored).toContain(`${typed} and keep it short`);
  });

  test.each([
    ["unmarked LF", `${typed}\nA sample paragraph shows how the clock ticks.`],
    [
      "unmarked CRLF",
      `${typed}\r\nA sample paragraph shows how the clock ticks.`,
    ],
    ["unmarked CR", `${typed}\rA sample paragraph shows how the clock ticks.`],
    ["unmarked NEXT LINE", `${typed}\u0085A sample paragraph shows how the clock ticks.`],
    ["unmarked vertical tab", `${typed}\vA sample paragraph shows how the clock ticks.`],
    ["unmarked form feed", `${typed}\fA sample paragraph shows how the clock ticks.`],
    [
      "unmarked line separator",
      `${typed}\u2028A sample paragraph shows how the clock ticks.`,
    ],
    [
      "unmarked paragraph separator",
      `${typed}\u2029A sample paragraph shows how the clock ticks.`,
    ],
    [
      "marked paste",
      `${typed} <pasted_content id="p1">\nA sample paragraph.\n</pasted_content id="p1">`,
    ],
  ])("skips a multiline Codex prompt with %s", async (name, prompt) => {
    const t = setup(name, { reply: good });
    const result = await t.hook(["codex"], input(prompt));
    expect({ result, called: t.called(), logEntries: t.log().length }).toEqual({
      result: silent,
      called: false,
      logEntries: 0,
    });
  });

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

  test.each(["\n", "\r\n", "\r", "\u0085", "\v", "\f"])(
    "coaches only the marked portion of a Codex prompt with %j line breaks",
    async (newline) => {
      const t = setup("marked-codex", { reply: good });
      const prompt = [
        " ",
        "  <eigo>",
        "can you explain why the nightly job",
        "take so long to finish",
        "</eigo>  ",
        "SENTINEL_FOOTER: An unmarked pasted paragraph follows the selection.",
        "<eigo>",
        "This second block is part of the footer.",
        "</eigo>",
      ].join(newline);
      const result = await t.hook(["codex"], input(prompt));
      expect(result.stdout).toBe(JSON.stringify({ systemMessage: shown }));
      const sent = readFileSync(t.stub.stdin, "utf8");
      expect(sent).toContain(typed);
      expect(sent).not.toContain("SENTINEL_FOOTER");
      expect(sent).not.toContain("This second block");
      expect(sent).not.toContain("<eigo>");
      expect(t.log()).toMatchObject([{ host: "codex", typed, outcome: "changed" }]);
    },
  );

  test("coaches a single-line Codex prompt that mentions the Eigo tag", async () => {
    const t = setup("codex-mention", { reply: good });
    const prompt = "can you explain how the <eigo> tag works for a regular prompt";
    await t.hook(["codex"], input(prompt));
    expect(readFileSync(t.stub.stdin, "utf8")).toContain(prompt);
    expect(t.log()).toMatchObject([{ host: "codex", typed: prompt }]);
  });

  test.each([
    ["one-line opening and closing markers", `<eigo>${typed}</eigo> A sample paragraph shows how the clock ticks.`],
    ["one-line opening marker only", `  <EIGO> ${typed} A sample paragraph shows how the clock ticks.`],
    ["empty", "<eigo>\n \n</eigo>\nA sample paragraph shows how the clock ticks."],
    ["unclosed", `<eigo>\n${typed}`],
    ["opening marker after prose", `${typed}\n<eigo>\n${typed}\n</eigo>`],
    ["inline opening marker", `<eigo> ${typed}\n</eigo>`],
    ["inline closing marker", `<eigo>\n${typed} </eigo>`],
    ["malformed marker before closing", `<eigo>\n${typed}\n</eigo >\n${typed}\n</eigo>`],
    ["uppercase marker before closing", `<eigo>\n${typed}\n</EIGO>\n${typed}\n</eigo>`],
    ["nested markers", `<eigo>\n${typed}\n<eigo>\n${typed}\n</eigo>\n</eigo>`],
    ["a command", `<eigo>\n/quiz ${typed}\n</eigo>`],
    ["generated text", `<eigo>\nYou are execution-only. ${typed}\n</eigo>`],
    ["a secret", `<eigo>\n${typed} Authorization: Bearer synthetic-example\n</eigo>`],
  ])("skips a marked Codex prompt with %s", async (name, prompt) => {
    const t = setup(name, { reply: good });
    const result = await t.hook(["codex"], input(prompt));
    expect({ result, called: t.called(), logEntries: t.log().length }).toEqual({
      result: silent,
      called: false,
      logEntries: 0,
    });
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
