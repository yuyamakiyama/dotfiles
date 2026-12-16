import { describe, expect, test } from "bun:test";
import {
  CODE_PLACEHOLDER,
  LINK_PLACEHOLDER,
  MAX_WORDS,
  MIN_WORDS,
  hasJapanese,
  isCommand,
  isGenerated,
  looksSecret,
  skipReason,
  typedText,
  wordCount,
  type SkipReason,
} from "./eigo-text.ts";

const fence = "```";
const words = (n: number): string =>
  Array.from({ length: n }, () => "word").join(" ");
const fake = {
  github: ["gh", "p_", "a1B2c3D4".repeat(5)].join(""),
  openai: ["s", "k-", "a1b2c3d4".repeat(4)].join(""),
  slack: ["xo", "xb-", "1234567890-abcdefghij"].join(""),
  aws: ["AK", "IA", "ABCDEFGHIJKLMNOP"].join(""),
  jwt: [
    "ey",
    "J",
    "a1B2c3D4".repeat(3),
    ".",
    "a1B2c3D4".repeat(3),
    ".",
    "a1B2c3D4".repeat(2),
  ].join(""),
  hex: "3f9c1a7e".repeat(5),
  pem: ["-----BEGIN ", "PRIVATE KEY-----"].join(""),
  assignment: ["pass", "word: ", "hunter2hunter2"].join(""),
  bearerHeader: ["Authorization: ", "Bearer ", "synthetic-example"].join(""),
  databaseAssignment: ["DB_", "PASSWORD", "=synthetic-example"].join(""),
};

describe("typedText", () => {
  test.each([
    [
      "plain text is kept",
      "can you explain why the build take so long on my laptop",
      "can you explain why the build take so long on my laptop",
    ],
    [
      "fenced block",
      `please look at this error and tell me what is wrong\n${fence}\nboom: x is not a function\n${fence}`,
      "please look at this error and tell me what is wrong",
    ],
    [
      "unclosed fence",
      `here is the output i got from the script\n${fence}\nline one\nline two`,
      "here is the output i got from the script",
    ],
    [
      "marked paste",
      'summarize what this note is saying to me\n<pasted_content id="ab12">\nthe cat sat on the mat for a long time today\n</pasted_content id="ab12">\nand keep it short',
      "summarize what this note is saying to me and keep it short",
    ],
    [
      "inline marked paste preserves prose on both sides",
      'compare these examples <pasted_content id="p1">pasted body</pasted_content id="p1"> and list differences',
      "compare these examples and list differences",
    ],
    [
      "successive marked pastes with bare and named closing tags",
      'compare this <pasted_content id="p1">first body</pasted_content> with that <pasted_content id="p2">second body</pasted_content id="p2"> for me',
      "compare this with that for me",
    ],
    [
      "a mismatched closing marker discards the uncertain remainder",
      'compare these examples <pasted_content id="p1">\nprivate words\n</pasted_content id="p2"> private suffix',
      "compare these examples",
    ],
    [
      "an unclosed inline opener removes its body",
      'compare these examples <pasted_content id="p1"\nprivate words on later lines',
      "compare these examples",
    ],
    [
      "unclosed paste marker",
      'explain the part below in simple words\n<pasted_content id="zz">\nsome pasted words that never end',
      "explain the part below in simple words",
    ],
    [
      "placeholder",
      "compare [Pasted text #1 +42 lines] with the previous version and list the differences",
      "compare with the previous version and list the differences",
    ],
    [
      "quoted and table lines",
      "i do not understand this comment from the reviewer\n> please extract this into a helper\n| a | b |\n❯ an older prompt",
      "i do not understand this comment from the reviewer",
    ],
    [
      "indented lines",
      "the second step fails when i run it locally\n    at run (app.ts:3:1)\n\tindented with a tab",
      "the second step fails when i run it locally",
    ],
    [
      "log lines",
      "why does this happen only on the first run\n2027-01-05T10:00:00Z ERROR connection refused\n[10:42:07] retrying\nERROR: gave up\nTypeError: x is undefined\nTraceback (most recent call last):\nat run (app.ts:3:1)",
      "why does this happen only on the first run",
    ],
    [
      "symbol-dense line",
      "is this line doing what i think it does\nconst x = items.map((i) => ({ id: i.id }));",
      "is this line doing what i think it does",
    ],
    [
      "a sentence starting with at is kept",
      "at least tell me why the cache is empty after a restart",
      "at least tell me why the cache is empty after a restart",
    ],
    [
      "inline code",
      "why does `loadItems` return nothing when the list is empty",
      "why does [code] return nothing when the list is empty",
    ],
    [
      "url",
      "open https://example.com/docs/page?x=1 and tell me what the second section says",
      "open [link] and tell me what the second section says",
    ],
    [
      "lines joined, spaces collapsed",
      "first   make the list sortable\n\nthen add a test   for the empty case",
      "first make the list sortable then add a test for the empty case",
    ],
  ])("%s", (_name, prompt, expected) => {
    expect(typedText(prompt)).toBe(expected);
  });
});

describe("wordCount", () => {
  test.each([
    ["fix it", 2],
    ["it's a well-known issue", 4],
    ["why does [code] return nothing when the list is empty", 9],
    ["open [link] and read 3 sections", 4],
    ["", 0],
  ])("%s → %d", (text, expected) => {
    expect(wordCount(text)).toBe(expected);
  });
});

describe("additions beyond the spec", () => {
  test("the limits and the placeholders are single constants", () => {
    expect([MIN_WORDS, MAX_WORDS]).toEqual([8, 150]);
    expect([CODE_PLACEHOLDER, LINK_PLACEHOLDER]).toEqual(["[code]", "[link]"]);
    expect(typedText("run `x` then open https://example.com now")).toBe(
      `run ${CODE_PLACEHOLDER} then open ${LINK_PLACEHOLDER} now`,
    );
  });
  test.each([
    ["ひらがな in a sentence", true],
    ["カタカナ in a sentence", true],
    ["漢字 in a sentence", true],
    ["plain English with an em dash — and a café", false],
  ])("hasJapanese(%s) → %p", (text, expected) => {
    expect(hasJapanese(text)).toBe(expected);
  });
});

describe("isCommand", () => {
  test.each(["/quiz", "  /polish this text", "$orca-cli list the worktrees"])(
    "%s",
    (p) => {
      expect(isCommand(p)).toBe(true);
    },
  );
  test("a slash later in the sentence is not a command", () => {
    expect(isCommand("can you run /quiz later")).toBe(false);
  });
});

describe("isGenerated", () => {
  test.each([
    'Answers for the /ticket-kickoff questions on "ABC-1 Add a thing":\n1. yes',
    "Apply this fix plan from the /pr-review review of the branch",
    "You are working inside Orca, a multi-agent IDE. You are a dispatched worker.",
    "You have new orchestration messages. They arrive next, one at a time; act on each.",
    "You are execution-only. Design decisions are forbidden.",
    "Base directory for this skill: /tmp/skill",
    "[Artifact comment sent to Claude] please fix the heading",
    "<task-notification>\n<task-id>1</task-id>\n</task-notification>",
    "please check this for me\n<system-reminder>note</system-reminder>",
    '<teammate-message teammate_id="lead">do the thing</teammate-message>',
    '<cross-session-message from="worker">done</cross-session-message>',
    "<command-name>/clear</command-name>",
    "[Orca: this came from your owner.] continue with the next step",
    "Do not call any tools and do not continue the task. Write the message the user is most likely to send you next.",
    "[Your SOUL.md was updated; this replaces your earlier standing instructions.] I help the owner understand the team.",
    '<send_user_message_question_reply> [{"answer":"both","question":"Do you need this from home too?"}] </send_user_message_question_reply>',
  ])("%s", (p) => {
    expect(isGenerated(p)).toBe(true);
  });
  test("an ordinary sentence is not generated", () => {
    expect(
      isGenerated("can you explain why the build take so long on my laptop"),
    ).toBe(false);
  });
});

describe("looksSecret", () => {
  test.each(Object.entries(fake))("%s", (_name, secret) => {
    expect(
      looksSecret(`please use ${secret} when you call the test server for me`),
    ).toBe(true);
  });
  test.each([
    "rename the branch feat/abc-706-batch-search-results to something shorter please",
    "the token is expired so the login fails every morning for me",
    "please update the password reset page copy to be more friendly",
  ])("not a secret: %s", (text) => {
    expect(looksSecret(text)).toBe(false);
  });
});

describe("skipReason", () => {
  test.each<[SkipReason, string]>([
    ["command", "/quiz"],
    ["command", "$deploy the thing to the test server right now please"],
    [
      "generated",
      "You are execution-only. Design decisions are forbidden for you in this task.",
    ],
    ["short", "fix the failing test"],
    ["short", "can you explain why this test fails"],
    ["short", `fix it please\n${fence}\n${words(200)}\n${fence}`],
    ["long", words(151)],
    [
      "non-english",
      "このテストが落ちる理由を教えてください please explain it in simple words for me",
    ],
    [
      "secret",
      `please use ${fake.github} when you call the test server for me`,
    ],
  ])("%s: %s", (reason, prompt) => {
    expect(skipReason(prompt)).toBe(reason);
  });

  test.each(["can you explain why this test keeps failing", words(150)])(
    "eligible: %s",
    (prompt) => {
      expect(skipReason(prompt)).toBeUndefined();
    },
  );
});
