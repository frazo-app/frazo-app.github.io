// The backup file (teacher-module 07, D9): one JSON file of the same shape as the browser store; loading it merges by
// Assignment id and never duplicates; a newer file is refused in plain words; the quiet "Zapisz kopię" banner rule.
import test from "node:test";
import assert from "node:assert/strict";
import { toBackupFile, readBackupFile, mergeStates, backupBanner, markSaved, BACKUP_VERSION } from "./backup.js";
import { emptyState, addGroup, recordAssignment, addResults, setSize, loadState, saveState } from "./groups.js";
import { readPasted } from "./results.js";

const NOW = "2027-01-10T09:00:00.000Z";
const DAY = 24 * 3600 * 1000;
const at = (days) => new Date(Date.parse(NOW) + days * DAY).toISOString();
const MADE = { assignmentId: "k3x9q2ma", due: "2027-01-15", signature: "Pani Ania", link: "https://frazo-app.github.io/z/?v=2&a=k3x9q2ma",
  items: ["sharpener", "pencil case", "I have a red pencil", "ruler", "don't worry"] };
const OLA = "Imię: Ola K.\nhttps://frazo-app.github.io/tworz/#r=2~k3x9q2ma~20270115~20270116~s20270110.h202701112.b202701161.x.n20270112~2.3.5";
const STAS = "Imię: Staś\nhttps://frazo-app.github.io/tworz/#r=2~k3x9q2ma~20270115~20270114~s20270110.x.x.x.x";

function teacher() {
  let s = addGroup(emptyState(), "4b · angielski", "Kids Can! 1", NOW);
  s = recordAssignment(s, { ...MADE, groupId: s.groups[0].id }, NOW);
  s = setSize(s, "k3x9q2ma", "14", NOW);
  return addResults(s, [readPasted(OLA)], null, NOW).state;
}
const memory = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }; };

test("save, clear the browser's storage, load the backup: Groups and results come back exactly", () => {
  const s = teacher();
  const file = toBackupFile(s, at(1));
  assert.match(file.name, /^frazo-zadania-kopia-2027-01-11\.json$/);
  assert.ok(!file.name.includes("Ola"), "no child's name in a file name");
  const store = memory();
  const fresh = loadState(store).state; // cleared storage
  const got = readBackupFile(file.text);
  assert.equal(got.error, undefined);
  const merged = mergeStates(fresh, got.state);
  assert.deepEqual(merged.groups, s.groups);
  assert.deepEqual(merged.assignments, s.assignments);
  assert.equal(saveState(store, merged), true);
  assert.deepEqual(loadState(store).state.assignments, s.assignments);
});

test("the file has a version; a newer one is refused in plain words; a wrong file too", () => {
  const doc = JSON.parse(toBackupFile(teacher(), NOW).text);
  assert.equal(doc.version, BACKUP_VERSION);
  assert.match(readBackupFile(JSON.stringify({ ...doc, version: BACKUP_VERSION + 1 })).error, /nowszej wersji strony/);
  assert.match(readBackupFile("hello").error, /To nie jest kopia/);
  assert.match(readBackupFile(JSON.stringify({ version: 1 })).error, /To nie jest kopia/);
});

test("merge of two backups: by Assignment id and child, never a duplicate, either order, twice the same", () => {
  const a = teacher();
  let b = recordAssignment(emptyState(), { ...MADE, assignmentId: "00000002", due: "2027-01-22" }, NOW);
  b = addResults(b, [readPasted(STAS), readPasted(OLA)], null, NOW).state; // knows k3x9q2ma only from results
  const ab = mergeStates(a, b);
  assert.deepEqual(ab.assignments.map((x) => x.id).sort(), ["00000002", "k3x9q2ma"]);
  const k = ab.assignments.find((x) => x.id === "k3x9q2ma");
  assert.equal(k.known, true, "the made entry wins over one rebuilt from a result");
  assert.equal(k.size, 14);
  assert.deepEqual(k.results.map((r) => r.read.childName).sort(), ["Ola K.", "Staś"]);
  assert.deepEqual(mergeStates(ab, b), ab, "loading the same file twice changes nothing");
  const ba = mergeStates(b, a);
  assert.deepEqual(ba.assignments.find((x) => x.id === "k3x9q2ma").results.length, 2);
  assert.equal(ab.groups.length, 1);
});

test("the banner: only when something changed and more than 7 days passed since the last save", () => {
  assert.equal(backupBanner(emptyState(), NOW), null, "nothing to save");
  const s = teacher(); // changed at NOW, never saved
  assert.equal(backupBanner(s, at(7)), null);
  assert.equal(backupBanner(s, at(8)), "Zapisz kopię (jeszcze żadnej)");
  const saved = markSaved(s, NOW);
  assert.equal(backupBanner(saved, at(12)), null, "saved, nothing changed since");
  const changed = setSize(saved, "k3x9q2ma", "15", at(1));
  assert.equal(backupBanner(changed, at(7)), null);
  assert.equal(backupBanner(changed, at(12)), "Zapisz kopię (ostatnia 12 dni temu)");
});
