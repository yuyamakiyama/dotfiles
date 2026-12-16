import { afterAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TIMEOUT_MS, runSidecar, sidecarCommand } from "./eigo-sidecar.ts";
import { makeStub } from "./eigo-testing.ts";

const root = mkdtempSync(join(tmpdir(), "eigo-sidecar-"));
const fresh = (name: string): string => join(root, name);
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("sidecarCommand", () => {
  test("claude: the exact argv", () => {
    const c = sidecarCommand("claude", "INSTR", "/d", {});
    expect(c.argv).toEqual([
      "claude",
      "-p",
      "--safe-mode",
      "--tools",
      "",
      "--model",
      "haiku",
      "--no-session-persistence",
      "INSTR",
    ]);
    expect(c.argv.indexOf("--tools")).toBeLessThan(c.argv.indexOf("--model"));
    expect(c.argv.at(-2)).toBe("--no-session-persistence");
    expect(c.stdin).toBeUndefined();
    expect(c.outFile).toBeUndefined();
    expect(c.cwd).toBe("/d/sidecar-cwd");
    expect(c.timeoutMs).toBe(10000);
  });
  test("codex: the exact argv", () => {
    const c = sidecarCommand("codex", "INSTR", "/d", {});
    const out = c.outFile ?? "";
    expect(out.startsWith("/d/sidecar-out/")).toBe(true);
    expect(c.argv).toEqual([
      "codex",
      "exec",
      "--ephemeral",
      "--skip-git-repo-check",
      "--ignore-user-config",
      "--ignore-rules",
      "--disable",
      "hooks",
      "-s",
      "read-only",
      "-m",
      "gpt-6-luna",
      "-c",
      "model_reasoning_effort=low",
      "-c",
      "skills.include_instructions=false",
      "-o",
      out,
      "-",
    ]);
    expect(c.stdin).toBe("INSTR");
    expect(c.cwd).toBe("/d/sidecar-cwd");
    expect(c.timeoutMs).toBe(10000);
    expect(TIMEOUT_MS).toEqual({ claude: 10000, codex: 10000 });
  });
  test("vendor boundary: neither command names the other vendor", () => {
    const claude = sidecarCommand("claude", "I", "/d", {})
      .argv.slice(0, -1)
      .join(" ");
    const codex = sidecarCommand("codex", "I", "/d", {}).argv.join(" ");
    expect(claude).not.toMatch(/codex|gpt|exec/);
    expect(codex).not.toMatch(/claude|haiku|safe-mode/);
  });
  test("the stub replaces only the binary", () => {
    const real = sidecarCommand("claude", "I", "/d", {});
    const stubbed = sidecarCommand("claude", "I", "/d", {
      EIGO_MODEL_STUB: "/tmp/stub",
    });
    expect(stubbed.argv).toEqual(["/tmp/stub", ...real.argv.slice(1)]);
    expect(
      sidecarCommand("claude", "I", "/d", { EIGO_MODEL_STUB: "" }).argv[0],
    ).toBe("claude");
  });
});

describe("runSidecar", () => {
  test("claude shape: reply from stdout, empty folder, nested guard set", async () => {
    const dir = fresh("a");
    const stub = makeStub(join(dir, "stub"), { reply: "REPLY TEXT\n" });
    const result = await runSidecar(
      sidecarCommand("claude", "INSTR", dir, { EIGO_MODEL_STUB: stub.path }),
      process.env,
    );
    expect(result.ok && result.text).toBe("REPLY TEXT");
    expect(readFileSync(stub.nested, "utf8")).toBe("1");
    expect(realpathSync(readFileSync(stub.cwd, "utf8").trim())).toBe(
      realpathSync(join(dir, "sidecar-cwd")),
    );
    expect(readdirSync(join(dir, "sidecar-cwd"))).toEqual([]);
    expect(readFileSync(stub.argv, "utf8").split("\n").slice(0, 8)).toEqual([
      "-p",
      "--safe-mode",
      "--tools",
      "",
      "--model",
      "haiku",
      "--no-session-persistence",
      "INSTR",
    ]);
  });
  test("codex shape: instruction on stdin, reply from the -o file, file removed", async () => {
    const dir = fresh("b");
    const stub = makeStub(join(dir, "stub"), { reply: "FROM FILE" });
    const command = sidecarCommand("codex", "INSTR", dir, {
      EIGO_MODEL_STUB: stub.path,
    });
    const result = await runSidecar(command, process.env);
    expect(result.ok && result.text).toBe("FROM FILE");
    expect(readFileSync(stub.stdin, "utf8")).toBe("INSTR");
    expect(existsSync(command.outFile ?? "")).toBe(false);
    expect(readFileSync(stub.argv, "utf8")).toContain("--disable\nhooks\n");
  });
  test.each(["missing", "empty"])("Codex rejects diagnostic stdout with a %s reply file", async (file) => {
    const dir = fresh(`codex-${file}`);
    const command = sidecarCommand("codex", "INSTR", dir, {});
    const result = await runSidecar({
      ...command,
      argv: ["/bin/sh", "-c", [
        "cat >/dev/null",
        'if [ "$2" = empty ]; then printf "  " > "$1"; fi',
        'printf "Diagnostic stdout"',
      ].join("\n"), "eigo-stub", command.outFile ?? "", file],
    }, process.env);
    expect(result.ok).toBe(false);
    expect(existsSync(command.outFile ?? "")).toBe(false);
  });

  test.each([
    ["a non-zero exit", { reply: "x", exitCode: 3 }],
    ["an empty reply", { reply: "" }],
  ])("not ok on %s", async (_name, behaviour) => {
    const dir = fresh(`c-${behaviour.reply}`);
    const stub = makeStub(join(dir, "stub"), behaviour);
    const result = await runSidecar(
      sidecarCommand("claude", "I", dir, { EIGO_MODEL_STUB: stub.path }),
      process.env,
    );
    expect(result.ok).toBe(false);
  });
  test("not ok when the binary is missing, without throwing", async () => {
    const dir = fresh("d");
    const result = await runSidecar(
      sidecarCommand("claude", "I", dir, {
        EIGO_MODEL_STUB: join(dir, "nope"),
      }),
      process.env,
    );
    expect(result.ok).toBe(false);
  });
  test("a timeout kills the child and returns quickly", async () => {
    const dir = fresh("e");
    const stub = makeStub(join(dir, "stub"), {
      reply: "late",
      sleepSeconds: 2,
    });
    const command = {
      ...sidecarCommand("claude", "I", dir, { EIGO_MODEL_STUB: stub.path }),
      timeoutMs: 200,
    };
    const started = Date.now();
    const result = await runSidecar(command, process.env);
    expect(result.ok).toBe(false);
    expect(Date.now() - started).toBeLessThan(1500);
    await Bun.sleep(2300);
    expect(existsSync(stub.done)).toBe(false);
  });
});
