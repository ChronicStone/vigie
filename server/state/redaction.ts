import { whenLoaded } from "../extensions/index.ts";
import { type Masking, maskingOf, type NameRule, type RedactionRules, maskByDefault } from "../lib/redact.ts";
import { db } from "./db.ts";
import { projectSetting, saveProjectSetting } from "./project-settings.ts";

/**
 * The masking rules in use, for each project: those written in Settings, those of `project({ redact })`, and those of a
 * definitions folder. They are kept as data. A definition that no longer loads keeps the rules it had, and rules nobody
 * can read stop ingestion, since storing what should have been masked cannot be undone.
 */
export type RulesFrom = "settings" | "code";
const SETTING = { settings: "redaction", code: "redaction.code" } as const;
const FOLDER = "redaction.folder";

export class MaskingUnknown extends Error {}

const ready = new Map<string, Masking>();

export function rulesOf(project: string, from: RulesFrom): RedactionRules {
  const text = projectSetting(project, SETTING[from]);
  if (!text) return {};
  try {
    return JSON.parse(text) as RedactionRules;
  } catch {
    throw new MaskingUnknown(`The masking rules of ${project} cannot be read. Save them again in Settings.`);
  }
}
export function saveRules(project: string, from: RulesFrom, rules: RedactionRules) {
  saveProjectSetting(project, SETTING[from], JSON.stringify(rules));
  ready.delete(project);
}

export const together = (...all: readonly RedactionRules[]): RedactionRules => ({
  attributes: all.flatMap(({ attributes = [] }) => attributes),
  paths: all.flatMap(({ paths = [] }) => paths),
  patterns: all.flatMap(({ patterns = [] }) => patterns),
});

/** What to mask for a project, or an error when that is not known. */
export function maskingFor(project: string): Masking {
  if (unread.length) throw new MaskingUnknown(`${unread.join(", ")} may hold masking rules and cannot be read. Fix it, and nothing is lost: apps send again.`);
  const known = ready.get(project);
  if (known) return known;
  const masking = maskingOf(together(rulesOf(project, "code"), rulesOf(project, "settings")), folderRules());
  ready.set(project, masking);
  return masking;
}

/** Rules of a definitions folder, by file, as data: `defineRedactor({ keys, paths, mask })`. */
type FolderRules = { names: { source: string; flags: string; mask: string; id: string }[]; paths: string[] };
let folder = readFolder();
let unread: string[] = [];
function readFolder(): Record<string, FolderRules> {
  try {
    return JSON.parse(db.query<{ value: string }, [string]>("SELECT value FROM settings WHERE key = ?").get(FOLDER)?.value ?? "{}") as Record<string, FolderRules>;
  } catch {
    return {};
  }
}
export const folderRules = () => ({
  names: Object.values(folder).flatMap(({ names }) => names.map(({ source, flags, mask, id }): NameRule => ({ id, mask, name: new RegExp(source, flags.replace(/[gy]/g, "")) }))),
  paths: Object.values(folder).flatMap(({ paths }) => paths),
});

type Redactor = { file: string; name: string; keys?: RegExp; paths?: string[]; mask?: string };
whenLoaded.add(({ redactors, loaded }, failed) => {
  const { kept, unread } = setFolderRules(redactors, failed);
  for (const entry of loaded) {
    if (kept.includes(entry.file)) entry.error += ". The masking rules it had stay in use.";
    if (unread.includes(entry.file)) entry.error += ". It may hold masking rules, so nothing is accepted until it loads.";
  }
});
/**
 * Called each time the folder is read. A file that fails keeps the rules it had: `kept` names those files. One that never
 * loaded and speaks of masking leaves nothing to fall back on, so nothing is accepted until it loads.
 */
export function setFolderRules(redactors: readonly Redactor[], failed: readonly { file: string; text: string }[]) {
  const next: Record<string, FolderRules> = {};
  for (const { file, name, keys, paths = [], mask = "[REDACTED]" } of redactors) {
    const rules = (next[file] ??= { names: [], paths: [] });
    if (keys) rules.names.push({ source: keys.source, flags: keys.flags, mask, id: `redactor:${name}` });
    rules.paths.push(...paths);
  }
  const kept: string[] = [];
  unread = [];
  for (const { file, text } of failed) {
    if (folder[file]) {
      next[file] = folder[file];
      kept.push(file);
    } else if (/\bdefineRedactor\b|\bredact\s*:/.test(text)) unread.push(file);
  }
  if (JSON.stringify(next) !== JSON.stringify(folder)) saveProjectSetting("default", FOLDER, JSON.stringify(next));
  folder = next;
  ready.clear();
  maskByDefault(maskingOf({}, folderRules()));
  return { kept, unread };
}
maskByDefault(maskingOf({}, folderRules()));
