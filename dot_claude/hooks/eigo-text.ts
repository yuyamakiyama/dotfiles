export type SkipReason =
  | "command"
  | "generated"
  | "non-english"
  | "short"
  | "long"
  | "secret";

export const MIN_WORDS = 8;
export const MAX_WORDS = 150;
export const CODE_PLACEHOLDER = "[code]";
export const LINK_PLACEHOLDER = "[link]";

const inlineCode = /`[^`\n]*`/g;
const url = /\b(?:https?:\/\/|www\.)\S+/g;
const discardedLines = [
  /^(?:[>|│├└❯›⏺⎿]|\$ )/,
  /^\[?\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/,
  /^\[?\d{1,2}:\d{2}(:\d{2})?\]?\s/,
  /^\[?(ERROR|WARN|WARNING|INFO|DEBUG|TRACE|FATAL)\]?[: ]/,
  /^[A-Za-z.]*(Error|Exception):/,
  /^Traceback \(most recent call last\)/,
  /^File ".*", line \d+/,
  /^at \S.*:\d+/,
];
const symbolDense = (line: string): boolean => {
  const clean = line.replace(inlineCode, "").replace(url, "");
  const symbols = clean.match(/[{}[\]();=<>$#\\|]/g) ?? [];
  return symbols.length > clean.length * 0.08;
};

export const typedText = (prompt: string): string =>
  prompt
    .replace(/\r\n/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/<pasted_content\b(?:[\t ]+id="([^"\n]*)"[\t ]*>(?:(?!<\/?pasted_content\b)[\s\S])*<\/pasted_content(?:[\t ]+id="\1")?[\t ]*>|[\s\S]*)/g, " ")
    .replace(/^[\t ]*(`{3,}|~{3,})[^\n]*\n?(?:[\s\S]*?^[\t ]*\1[`~]*[\t ]*$|[\s\S]*)/gm, "")
    .replace(/\[(?:Pasted text|Pasted image|Pasted Content|Image)[^\]]*\]/g, "")
    .split("\n")
    .filter((line) => !/^(?:\t| {4})/.test(line) &&
      !discardedLines.some((pattern) => pattern.test(line.trimStart())) &&
      !symbolDense(line))
    .map((line) => line.replace(inlineCode, CODE_PLACEHOLDER).replace(url, LINK_PLACEHOLDER))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

export const wordCount = (text: string): number =>
  (text.replaceAll(CODE_PLACEHOLDER, "").replaceAll(LINK_PLACEHOLDER, "")
    .match(/[A-Za-z][A-Za-z'’-]*/g) ?? []).length;

export const hasJapanese = (text: string): boolean => /[\u3040-\u30ff\u3400-\u9fff]/.test(text);
export const isCommand = (prompt: string): boolean => /^[/\$]/.test(prompt.trimStart());

const generatedPrefixes = [
  "Answers for the /ticket-kickoff questions on",
  "Apply this fix plan from the /pr-review review",
  "You are working inside Orca",
  "You have new orchestration messages",
  "You are execution-only.",
  "Base directory for this skill",
  "[Artifact comment sent to Claude]",
  "Do not call any tools and do not continue the task",
  "[Your SOUL.md was updated",
];

export const isGenerated = (prompt: string): boolean =>
  generatedPrefixes.some((prefix) => prompt.trimStart().startsWith(prefix)) ||
  /<(?:task-notification|system-reminder|teammate-message|cross-session-message|command-name>|command-message>|local-command-stdout>|local-command-caveat>|send_user_message_question_reply>)/.test(prompt) ||
  /^[\t ]*\[Orca[: ]/m.test(prompt);

const secretPatterns = [
  /\bsk-[A-Za-z0-9_-]{16,}/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\bglpat-[A-Za-z0-9_-]{16,}/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{30,}/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bauthorization[\t ]*:[\t ]*bearer[\t ]+[A-Za-z0-9._~+\/-]+/i,
  /\b(?:[a-z_]\w*_)?(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credentials?)\s*[:=]\s*\S{4,}/i,
];

const looksRandom = (word: string): boolean => {
  const core = word.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9=_-]+$/g, "");
  const transitions = core.match(/(?<=[A-Za-z])[0-9]|(?<=[0-9])[A-Za-z]/g) ?? [];
  return /^[A-Za-z0-9+/=_-]{24,}$/.test(core) && transitions.length >= 4;
};

export const looksSecret = (text: string): boolean =>
  secretPatterns.some((pattern) => pattern.test(text)) || text.split(/\s+/).some(looksRandom);

export const skipReason = (prompt: string): SkipReason | undefined => {
  if (isCommand(prompt)) return "command";
  if (isGenerated(prompt)) return "generated";
  const typed = typedText(prompt);
  if (hasJapanese(typed)) return "non-english";
  const count = wordCount(typed);
  if (count < MIN_WORDS) return "short";
  if (count > MAX_WORDS) return "long";
  return looksSecret(typed) ? "secret" : undefined;
};
