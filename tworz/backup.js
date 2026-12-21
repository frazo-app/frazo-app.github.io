// The backup file of the Assignment page (teacher-module 07, D9): the browser store's state (groups.js) as one JSON
// file the teacher saves on his computer and loads here or on another computer. Loading merges by Assignment id and
// never duplicates. Pure: the page does the download and the file picker. The file name carries a date only, never a
// child's name.
import { normalizeState } from "./groups.js";

export const BACKUP_FORMAT = "frazo-zadania-kopia";
export const BACKUP_VERSION = 1;
const DAY = 24 * 3600 * 1000;
const BANNER_DAYS = 7;

/** {name, text}: the file to download. */
export function toBackupFile(state, now) {
  const doc = { format: BACKUP_FORMAT, version: BACKUP_VERSION, savedAt: now, groups: state.groups, assignments: state.assignments };
  return { name: `${BACKUP_FORMAT}-${now.slice(0, 10)}.json`, text: JSON.stringify(doc, null, 1) };
}

/** {state} of a loaded file, or {error: what to tell the teacher}. */
export function readBackupFile(text) {
  let doc = null;
  try { doc = JSON.parse(text); } catch { doc = null; }
  if (!doc || typeof doc !== "object" || doc.format !== BACKUP_FORMAT) return { error: "To nie jest kopia Zadań z tej strony." };
  if (!Number.isInteger(doc.version) || doc.version > BACKUP_VERSION) {
    return { error: "Ta kopia jest z nowszej wersji strony. Odśwież stronę i wczytaj ją jeszcze raz." };
  }
  const state = normalizeState({ ...doc, dirtySince: null });
  return state ? { state } : { error: "To nie jest kopia Zadań z tej strony." };
}

const sameResult = (x, y) => x.key === y.key && x.read.today === y.read.today;

function mergeAssignment(a, b, groupIds) {
  // the entry made on a page (known) wins over one rebuilt from a pasted result; else the browser's own
  const [base, other] = !a.known && b.known ? [b, a] : [a, b];
  const groupId = [base.groupId, other.groupId].find((g) => g && groupIds.has(g)) || null;
  return {
    ...base,
    groupId,
    size: base.size ?? other.size,
    results: [...a.results, ...b.results.filter((r) => !a.results.some((x) => sameResult(x, r)))],
  };
}

/** The browser's state a with a loaded file's state b: Groups by id, Assignments by id, results by child and date. */
export function mergeStates(a, b) {
  const groups = [...a.groups, ...b.groups.filter((g) => !a.groups.some((x) => x.id === g.id))];
  const groupIds = new Set(groups.map((g) => g.id));
  const assignments = a.assignments.map((x) => {
    const y = b.assignments.find((z) => z.id === x.id);
    return y ? mergeAssignment(x, y, groupIds) : x;
  });
  for (const y of b.assignments) if (!a.assignments.some((x) => x.id === y.id)) assignments.push(y);
  const savedAt = [a.savedAt, b.savedAt].filter(Boolean).sort().pop() || null;
  return { ...a, groups, assignments, savedAt };
}

export const markSaved = (s, now) => ({ ...s, savedAt: now, dirtySince: null });

/** The quiet banner: something changed since the last save, and more than 7 days passed since it (or since the change). */
export function backupBanner(s, now) {
  if (!s.dirtySince) return null;
  const since = s.savedAt || s.dirtySince;
  const days = Math.floor((Date.parse(now) - Date.parse(since)) / DAY);
  if (days <= BANNER_DAYS) return null;
  return s.savedAt ? `Zapisz kopię (ostatnia ${days} dni temu)` : "Zapisz kopię (jeszcze żadnej)";
}
