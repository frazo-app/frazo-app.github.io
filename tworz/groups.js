// The Groups store of the Assignment page (teacher-module 07; D9, D21, D32, CONTEXT.md Group). One state shape for
// the browser store and the backup file (backup.js): Groups (the teacher's label, no members), the history of
// Assignments made on this page, and the results pasted back. Every function is pure (returns a new state); only
// loadState/saveState touch storage, and both survive a browser where storage throws. Nothing here goes to a network,
// and children's names (the parents' name lines inside results) never go into a link, a file name or a URL.
import { resultTable } from "./results.js";

export const STORE_KEY = "frazo.tworz.groups.v1";
export const STATE_VERSION = 1;

export const emptyState = () => ({ v: STATE_VERSION, groups: [], assignments: [], savedAt: null, dirtySince: null });

const clone = (x) => JSON.parse(JSON.stringify(x));
const touch = (s, now) => ({ ...s, dirtySince: s.dirtySince || now });
const cleanText = (s, max) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const newId = () => `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** A state read back from storage or a file: the known fields only; null when it is not one. */
export function normalizeState(x) {
  if (!x || typeof x !== "object" || !Array.isArray(x.groups) || !Array.isArray(x.assignments)) return null;
  return {
    v: STATE_VERSION,
    groups: x.groups.filter((g) => g && typeof g.id === "string").map((g) => ({ id: g.id, name: cleanText(g.name, 60), note: cleanText(g.note, 120) })),
    assignments: x.assignments.filter((a) => a && typeof a.id === "string").map((a) => ({
      id: a.id,
      assignmentId: a.assignmentId || null,
      groupId: a.groupId || null,
      made: a.made || null,
      due: a.due || null,
      signature: a.signature || "",
      items: Array.isArray(a.items) ? a.items.map(String) : [],
      link: a.link || null,
      size: Number.isInteger(a.size) && a.size > 0 ? a.size : null,
      known: Boolean(a.known),
      results: Array.isArray(a.results) ? a.results.filter((r) => r && r.read && !r.read.refused && typeof r.key === "string") : [],
    })),
    savedAt: x.savedAt || null,
    dirtySince: x.dirtySince || null,
  };
}

/** {state, storageOk}: storageOk false when the browser's storage is switched off (the page then asks for a backup). */
export function loadState(storage) {
  try {
    const raw = storage.getItem(STORE_KEY);
    let parsed = null;
    try { parsed = raw ? JSON.parse(raw) : null; } catch { parsed = null; }
    return { state: normalizeState(parsed) || emptyState(), storageOk: true };
  } catch {
    return { state: emptyState(), storageOk: false };
  }
}

/** true when stored. */
export function saveState(storage, state) {
  try {
    storage.setItem(STORE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- Groups

export function addGroup(s, name, note, now) {
  const n = cleanText(name, 60);
  if (!n) return s;
  return touch({ ...s, groups: [...s.groups, { id: newId(), name: n, note: cleanText(note, 120) }] }, now);
}

export function renameGroup(s, id, name, note, now) {
  const n = cleanText(name, 60);
  if (!n) return s;
  return touch({ ...s, groups: s.groups.map((g) => (g.id === id ? { ...g, name: n, note: cleanText(note, 120) } : g)) }, now);
}

/** A deleted Group's Assignments and results stay, under "Bez grupy". */
export function deleteGroup(s, id, now) {
  return touch({
    ...s,
    groups: s.groups.filter((g) => g.id !== id),
    assignments: s.assignments.map((a) => (a.groupId === id ? { ...a, groupId: null } : a)),
  }, now);
}

export function moveAssignment(s, key, groupId, now) {
  const g = groupId && s.groups.some((x) => x.id === groupId) ? groupId : null;
  return touch({ ...s, assignments: s.assignments.map((a) => (a.id === key ? { ...a, groupId: g } : a)) }, now);
}

/** D21: how many children got the Assignment, a number only; empty or not a number clears it. */
export function setSize(s, key, value, now) {
  const n = /^\s*\d{1,3}\s*$/.test(String(value ?? "")) ? Number(value) : null;
  return touch({ ...s, assignments: s.assignments.map((a) => (a.id === key ? { ...a, size: n > 0 ? n : null } : a)) }, now);
}

// ---------------------------------------------------------------- Assignments

/** The checked list's English (window.frazoDraft.items()) in link order, repeats dropped as link.js encode drops them. */
export function itemNamesOf(draft) {
  const seen = new Set();
  const out = [];
  for (const x of draft) {
    const key = x.status === "course" ? `c ${x.course.k} ${x.course.id}` : `${x.kind === "s" ? "s" : "w"} ${String(x.en).trim().toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(x.en);
  }
  return out;
}

const keyOfText = (signature, due) => `t:${signature}|${due}`;

/**
 * A link made on the page (ticket 06) goes into the history: {assignmentId, due, signature, link, items: [names],
 * groupId}. The same id again (Zmień: new date or signature) updates the entry and keeps its results.
 */
export function recordAssignment(s, m, now) {
  const today = now.slice(0, 10);
  const existing = s.assignments.find((a) => a.id === m.assignmentId);
  const groupId = m.groupId === undefined ? (existing ? existing.groupId : null) : m.groupId;
  const lastSize = [...s.assignments].reverse().find((a) => groupId && a.groupId === groupId && a.size)?.size ?? null;
  const entry = {
    id: m.assignmentId,
    assignmentId: m.assignmentId,
    groupId: groupId && s.groups.some((g) => g.id === groupId) ? groupId : null,
    made: existing?.made || today,
    due: m.due,
    signature: m.signature,
    items: m.items.slice(),
    link: m.link,
    size: existing ? existing.size : lastSize,
    known: true,
    results: existing ? existing.results : [],
  };
  const others = s.assignments.filter((a) => a.id !== m.assignmentId);
  return touch({ ...s, assignments: [...others, entry] }, now);
}

/** The Assignment a pasted result belongs to: by its id, else (no id) by the signature and the due date. */
function findFor(s, p) {
  const r = p.read;
  if (r.assignmentId) return s.assignments.find((a) => a.assignmentId === r.assignmentId);
  const same = s.assignments.filter((a) => a.due === r.due && p.signature && a.signature === p.signature);
  return same.length === 1 ? same[0] : s.assignments.find((a) => a.id === keyOfText(p.signature || "", r.due));
}

/**
 * Pasted messages (results.js readPasted) into their Assignments. A message of an Assignment this browser does not
 * know makes an entry from the message itself (in groupId, default Bez grupy). The same child again replaces the older
 * message when the table is built; the same message twice is kept once. Returns {state, added: [who], unread: n}.
 */
export function addResults(s, pasted, groupId, now) {
  let st = clone(s);
  const added = [];
  let unread = 0;
  for (const p of pasted) {
    if (p.read.refused) { unread++; continue; }
    let a = findFor(st, p);
    if (!a) {
      a = {
        id: p.read.assignmentId || keyOfText(p.signature || "", p.read.due),
        assignmentId: p.read.assignmentId,
        groupId: groupId && st.groups.some((g) => g.id === groupId) ? groupId : null,
        made: null,
        due: p.read.due,
        signature: p.signature || "",
        items: [],
        link: null,
        size: null,
        known: false,
        results: [],
      };
      st.assignments.push(a);
    }
    const same = (r) => r.key === p.key && r.read.today === p.read.today;
    a.results = [...a.results.filter((r) => !same(r)), { ...clone(p), pastedAt: now }];
    added.push(p.read.childName || "bez imienia");
  }
  if (added.length) st = touch(st, now);
  return { state: st, added, unread };
}

export function clearResults(s, key, now) {
  return touch({ ...s, assignments: s.assignments.map((a) => (a.id === key ? { ...a, results: [] } : a)) }, now);
}

export function clearAll(s, now) {
  return touch({ ...emptyState(), savedAt: s.savedAt }, now);
}

/** What the page shows of one Assignment: its results table and "wyniki: 9 z 14" (D21). */
export function assignmentView(a) {
  const table = resultTable(a.known ? { items: a.items } : null, a.results);
  return {
    table,
    counted: `wyniki: ${table.rows.length}${a.size ? ` z ${a.size}` : ""}`,
  };
}
