import { join } from "node:path";

type Json = Record<string, unknown>;

const SEVERITIES = ["critical", "high", "medium", "low"];
const EVENT_KINDS = ["trigger", "fail", "result"];
const NODE_STATUSES = ["same", "changed", "added", "removed"];
const LIMITS = { label: 80, code: 160, path: 160, value: 200, caption: 200 };
const FINDINGS_PLACEHOLDER = "{{FINDINGS_JSON}}";
const TITLE_PLACEHOLDER = "{{TITLE}}";

const isRecord = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isNonEmptyString = (v: unknown): v is string =>
  typeof v === "string" && v.trim() !== "";
const isCount = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0;

const requireStrings = (obj: Json, keys: string[], path: string): string[] =>
  keys
    .filter((k) => !isNonEmptyString(obj[k]))
    .map((k) => `${path}.${k} must be a non-empty string`);

const requireCounts = (obj: Json, keys: string[], path: string): string[] =>
  keys
    .filter((k) => !isCount(obj[k]))
    .map((k) => `${path}.${k} must be a non-negative number`);

const section = (data: Json, key: string, check: (obj: Json) => string[]): string[] => {
  const value = data[key];
  return isRecord(value) ? check(value) : [`${key} must be an object`];
};

const listOf = (
  data: Json,
  key: string,
  check: (item: Json, path: string) => string[],
): string[] => {
  const value = data[key];
  return Array.isArray(value)
    ? value.flatMap((item: unknown, i) =>
        isRecord(item) ? check(item, `${key}[${i}]`) : [`${key}[${i}] must be an object`],
      )
    : [`${key} must be an array`];
};

const checkFixOption = (o: unknown, path: string): string[] =>
  isRecord(o)
    ? [
        ...requireStrings(o, ["id", "label", "description"], path),
        ...(o.preview === undefined || typeof o.preview === "string"
          ? []
          : [`${path}.preview must be a string`]),
      ]
    : [`${path} must be an object`];

const checkFixOptions = (options: unknown, path: string): string[] => {
  if (options === undefined) return [];
  if (!Array.isArray(options) || options.length === 0) {
    return [`${path} must be an array with at least one option`];
  }
  const ids = options.flatMap((o: unknown) => (isRecord(o) && isNonEmptyString(o.id) ? [o.id] : []));
  const duplicates = ids.filter((id, i) => ids.indexOf(id) !== i);
  return [
    ...options.flatMap((o: unknown, i) => checkFixOption(o, `${path}[${i}]`)),
    ...(duplicates.length > 0
      ? [`${path} ids must be unique (duplicate: ${[...new Set(duplicates)].join(", ")})`]
      : []),
  ];
};

const checkGlossaryEntry = (g: unknown, path: string): string[] =>
  isRecord(g) ? requireStrings(g, ["term", "meaning"], path) : [`${path} must be an object`];

const checkGlossary = (glossary: unknown): string[] => {
  if (glossary === undefined) return [];
  if (!Array.isArray(glossary)) return ["glossary must be an array"];
  const terms = glossary.flatMap((g: unknown) =>
    isRecord(g) && isNonEmptyString(g.term) ? [g.term.trim().toLowerCase()] : [],
  );
  const duplicates = terms.filter((t, i) => terms.indexOf(t) !== i);
  return [
    ...glossary.flatMap((g: unknown, i) => checkGlossaryEntry(g, `glossary[${i}]`)),
    ...(duplicates.length > 0
      ? [`glossary terms must be unique, case-insensitive (duplicate: ${[...new Set(duplicates)].join(", ")})`]
      : []),
  ];
};

const tooLong = (value: unknown, max: number, path: string): string[] =>
  typeof value === "string" && value.length > max ? [`${path} must be at most ${max} characters`] : [];

const checkText = (obj: Json, key: string, max: number, path: string): string[] => [
  ...requireStrings(obj, [key], path),
  ...tooLong(obj[key], max, `${path}.${key}`),
];

const checkOptionalText = (obj: Json, key: string, max: number, path: string): string[] =>
  obj[key] === undefined ? [] : checkText(obj, key, max, path);

const checkList = (
  value: unknown,
  [min, max]: [number, number],
  noun: string,
  path: string,
  check: (item: Json, path: string) => string[],
): string[] =>
  Array.isArray(value)
    ? [
        ...(value.length >= min && value.length <= max ? [] : [`${path} must have ${min}-${max} ${noun}`]),
        ...value.flatMap((item: unknown, i) =>
          isRecord(item) ? check(item, `${path}[${i}]`) : [`${path}[${i}] must be an object`],
        ),
      ]
    : [`${path} must be an array`];

const recordsOf = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isRecord) : []);

const checkEvent = (e: Json, path: string): string[] => [
  ...(isCount(e.at) ? [] : [`${path}.at must be a number >= 0`]),
  ...(e.until === undefined || (isCount(e.until) && (!isCount(e.at) || e.until > e.at))
    ? []
    : [`${path}.until must be a number greater than at`]),
  ...checkText(e, "label", LIMITS.label, path),
  ...(e.kind === undefined || (typeof e.kind === "string" && EVENT_KINDS.includes(e.kind))
    ? []
    : [`${path}.kind must be one of ${EVENT_KINDS.join("|")}`]),
];

const checkTimeline = (p: Json, path: string): string[] => {
  const events = recordsOf(p.lanes).flatMap((lane) => recordsOf(lane.events));
  return [
    ...checkOptionalText(p, "unit", Infinity, path),
    ...checkList(p.lanes, [1, 4], "lanes", `${path}.lanes`, (lane, lanePath) => [
      ...checkText(lane, "label", LIMITS.label, lanePath),
      ...checkList(lane.events, [1, 6], "events", `${lanePath}.events`, checkEvent),
    ]),
    ...(events.length >= 2 ? [] : [`${path}.lanes must hold at least 2 events in total`]),
    ...(events.some((e) => e.kind === "fail") ? [] : [`${path}.lanes must hold at least one event with kind "fail"`]),
  ];
};

const checkBranchPath = (o: Json, path: string): string[] => [
  ...checkText(o, "when", LIMITS.path, path),
  ...checkText(o, "outcome", LIMITS.path, path),
  ...["taken", "expected"]
    .filter((k) => o[k] !== undefined && typeof o[k] !== "boolean")
    .map((k) => `${path}.${k} must be a boolean`),
];

const checkBranch = (p: Json, path: string): string[] => {
  const paths = recordsOf(p.paths);
  return [
    ...checkText(p, "input", LIMITS.value, path),
    ...checkText(p, "condition", LIMITS.code, path),
    ...checkList(p.paths, [2, 4], "paths", `${path}.paths`, checkBranchPath),
    ...["taken", "expected"]
      .filter((k) => paths.filter((o) => o[k] === true).length !== 1)
      .map((k) => `${path}.paths must have exactly one path with ${k}: true`),
    ...(paths.some((o) => o.taken === true && o.expected === true)
      ? [`${path}.paths: the taken and expected paths must differ`]
      : []),
  ];
};

const checkRecordField = (field: Json, path: string): string[] => [
  ...requireStrings(field, ["name"], path),
  ...["expected", "actual"].flatMap((k) =>
    typeof field[k] === "string" ? tooLong(field[k], LIMITS.value, `${path}.${k}`) : [`${path}.${k} must be a string`],
  ),
];

const checkRecord = (p: Json, path: string): string[] => [
  ...checkText(p, "expectedLabel", LIMITS.label, path),
  ...checkText(p, "actualLabel", LIMITS.label, path),
  ...checkList(p.fields, [1, 8], "fields", `${path}.fields`, checkRecordField),
  ...(recordsOf(p.fields).some((f) => f.expected !== f.actual)
    ? []
    : [`${path}.fields must have at least one field where expected and actual differ`]),
];

const PICTURE_CHECKS = new Map([
  ["timeline", checkTimeline],
  ["branch", checkBranch],
  ["record", checkRecord],
]);

const checkPicture = (picture: unknown, path: string): string[] => {
  if (picture === undefined) return [];
  if (!isRecord(picture)) return [`${path} must be an object`];
  const check = typeof picture.form === "string" ? PICTURE_CHECKS.get(picture.form) : undefined;
  return check ? check(picture, path) : [`${path}.form must be one of ${[...PICTURE_CHECKS.keys()].join("|")}`];
};

const checkChangeNode = (side: "before" | "after", other: Json[]) => (node: Json, path: string): string[] => {
  const forbidden = side === "before" ? "added" : "removed";
  const onOther = other.some((o) => o.id === node.id);
  const status = typeof node.status === "string" && NODE_STATUSES.includes(node.status) ? node.status : null;
  return [
    ...requireStrings(node, ["id"], path),
    ...checkText(node, "label", LIMITS.label, path),
    ...checkOptionalText(node, "code", LIMITS.code, path),
    ...(status === null ? [`${path}.status must be one of ${NODE_STATUSES.join("|")}`] : []),
    ...(status === forbidden ? [`${path}.status "${forbidden}" is not allowed in ${side}`] : []),
    ...((status === "same" || status === "changed") && !onOther
      ? [`${path}.id must exist on both sides for status "${status}"`]
      : []),
    ...((status === "added" || status === "removed") && status !== forbidden && onOther
      ? [`${path}.id must not exist on the other side for status "${status}"`]
      : []),
  ];
};

const checkChangeSide = (map: Json, side: "before" | "after"): string[] => {
  const path = `changeMap.${side}`;
  const other = recordsOf(map[side === "before" ? "after" : "before"]);
  const ids = recordsOf(map[side]).flatMap((n) => (isNonEmptyString(n.id) ? [n.id] : []));
  const duplicates = ids.filter((id, i) => ids.indexOf(id) !== i);
  return [
    ...checkList(map[side], [0, 7], "nodes", path, checkChangeNode(side, other)),
    ...(duplicates.length > 0
      ? [`${path} ids must be unique (duplicate: ${[...new Set(duplicates)].join(", ")})`]
      : []),
  ];
};

const checkChangeMap = (map: unknown): string[] => {
  if (map === undefined) return [];
  if (!isRecord(map)) return ["changeMap must be an object"];
  return [
    ...checkText(map, "caption", LIMITS.caption, "changeMap"),
    ...checkChangeSide(map, "before"),
    ...checkChangeSide(map, "after"),
    ...([map.before, map.after].some((side) => Array.isArray(side) && side.length >= 2)
      ? []
      : ["changeMap must have 2 or more nodes on at least one side"]),
  ];
};

const checkChangeNodeRefs = (data: Json): string[] => {
  const after = isRecord(data.changeMap) ? recordsOf(data.changeMap.after) : [];
  return (Array.isArray(data.findings) ? data.findings : []).flatMap((f: unknown, i) =>
    !isRecord(f) || f.changeNode === undefined || after.some((n) => n.id === f.changeNode)
      ? []
      : [`findings[${i}].changeNode must be the id of a changeMap.after node`],
  );
};

const checkFinding = (f: Json, path: string): string[] => [
  ...requireStrings(f, ["id", "title", "category", "verdict", "file", "defect", "failureScenario", "fix", "plain"], path),
  ...(typeof f.severity === "string" && SEVERITIES.includes(f.severity)
    ? []
    : [`${path}.severity must be one of ${SEVERITIES.join("|")}`]),
  ...(typeof f.line === "number" || isNonEmptyString(f.line)
    ? []
    : [`${path}.line must be a number or string`]),
  ...(f.reviewComment === undefined ? [] : requireStrings(f, ["reviewComment"], path)),
  ...(f.flow === undefined || Array.isArray(f.flow) ? [] : [`${path}.flow must be an array`]),
  ...(f.svg === undefined || typeof f.svg === "string" ? [] : [`${path}.svg must be a string`]),
  ...checkFixOptions(f.fixOptions, `${path}.fixOptions`),
  ...(f.flow !== undefined && f.picture !== undefined ? [`${path} must have flow or picture, not both`] : []),
  ...checkPicture(f.picture, `${path}.picture`),
];

const checkExcluded = (item: Json, path: string): string[] => [
  ...requireStrings(item, ["file", "claim", "reason"], path),
  ...(typeof item.line === "number" || isNonEmptyString(item.line)
    ? []
    : [`${path}.line must be a number or string`]),
];

const validate = (data: unknown): string[] =>
  isRecord(data)
    ? [
        ...requireStrings(data, ["title", "nextAction", "plainSummary"], "data"),
        ...checkGlossary(data.glossary),
        ...section(data, "mr", (mr) => requireStrings(mr, ["title", "url", "branch", "target", "sha"], "mr")),
        ...section(data, "pipeline", (p) =>
          requireCounts(p, ["candidates", "afterDedupe", "kept", "rejected", "filteredOut"], "pipeline"),
        ),
        ...listOf(data, "findings", checkFinding),
        ...checkChangeMap(data.changeMap),
        ...checkChangeNodeRefs(data),
        ...listOf(data, "rejected", checkExcluded),
        ...listOf(data, "filteredOut", checkExcluded),
      ]
    : ["root must be an object"];

const PREFERENCE_MARKER = /\s*[(\[]\s*recommended\s*[)\]]|\s*[\u2014\u2013-]+\s*recommended\b/gi;

const stripPreferenceMarker = (value: unknown): unknown =>
  typeof value === "string" ? value.replace(PREFERENCE_MARKER, "").trim() : value;

const normalizeFixOption = (option: unknown): unknown =>
  isRecord(option)
    ? {
        ...option,
        label: stripPreferenceMarker(option.label),
        description: stripPreferenceMarker(option.description),
      }
    : option;

const normalizeFinding = (finding: unknown): unknown =>
  isRecord(finding) && Array.isArray(finding.fixOptions)
    ? { ...finding, fixOptions: finding.fixOptions.map(normalizeFixOption) }
    : finding;

const normalizeFixOptions = (data: unknown): unknown =>
  isRecord(data) && Array.isArray(data.findings)
    ? { ...data, findings: data.findings.map(normalizeFinding) }
    : data;

const escapeForScript = (json: string): string =>
  json
    .replaceAll("</", "<\\/")
    .replaceAll("<!--", "\\u003c!--")
    .replaceAll(" ", "\\u2028")
    .replaceAll(" ", "\\u2029");

const escapeHtmlText = (s: string): string =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const injectOnce = (template: string, placeholder: string, value: string): string | null => {
  const parts = template.split(placeholder);
  return parts.length === 2 ? parts.join(value) : null;
};

const fail = (problems: string[]): never => {
  console.error(
    [`render failed with ${problems.length} problem(s):`, ...problems.map((p) => `  - ${p}`)].join("\n"),
  );
  return process.exit(1);
};

const parseJson = (text: string): { ok: true; value: unknown } | { ok: false; error: string } => {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
};

const main = async (args: string[]): Promise<void> => {
  const [input, output] = args;
  if (!input || !output) {
    return fail(["usage: bun render.ts <findings.json> <out.html>"]);
  }
  const inputFile = Bun.file(input);
  if (!(await inputFile.exists())) {
    return fail([`input not found: ${input}`]);
  }
  const parsed = parseJson(await inputFile.text());
  if (!parsed.ok) {
    return fail([`invalid JSON in ${input}: ${parsed.error}`]);
  }
  const problems = validate(parsed.value);
  if (problems.length > 0) {
    return fail(problems);
  }
  const data = normalizeFixOptions(parsed.value);
  const title = isRecord(data) && isNonEmptyString(data.title) ? data.title : "Code Review";
  const template = await Bun.file(join(import.meta.dir, "..", "template.html")).text();
  const withData = injectOnce(template, FINDINGS_PLACEHOLDER, escapeForScript(JSON.stringify(data)));
  if (withData === null) {
    return fail([`template must contain ${FINDINGS_PLACEHOLDER} exactly once`]);
  }
  const html = injectOnce(withData, TITLE_PLACEHOLDER, escapeHtmlText(title));
  if (html === null) {
    return fail([`template must contain ${TITLE_PLACEHOLDER} exactly once`]);
  }
  await Bun.write(output, html);
  console.log(`wrote ${output} (${html.length} bytes)`);
};

await main(process.argv.slice(2));
