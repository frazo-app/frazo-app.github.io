// The Groups store (teacher-module 07, D9, D21, D32): what the page keeps in this browser. Pure state functions plus
// a storage adapter that survives a browser with storage switched off.
import test from "node:test";
import assert from "node:assert/strict";
import { emptyState, loadState, saveState, recordAssignment, addGroup, renameGroup, deleteGroup, moveAssignment,
  setSize, addResults, clearResults, clearAll, itemNamesOf, assignmentView, STORE_KEY } from "./groups.js";
import { readPasted } from "./results.js";

const NOW = "2027-01-10T09:00:00.000Z";
const memory = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m }; };
const broken = { getItem() { throw new Error("SecurityError"); }, setItem() { throw new Error("SecurityError"); } };

const MADE = { assignmentId: "k3x9q2ma", due: "2027-01-15", signature: "Pani Ania", link: "https://frazo-app.github.io/z/?v=2&a=k3x9q2ma",
  items: ["sharpener", "pencil case", "I have a red pencil", "ruler", "don't worry"] };
const OLA_LINK = "Imię: Ola K.\nhttps://frazo-app.github.io/tworz/#r=2~k3x9q2ma~20270115~20270116~s20270110.h202701112.b202701161.x.n20270112~2.3.5";

test("no Group and no stored data: an empty state, the page works", () => {
  const { state, storageOk } = loadState(memory());
  assert.deepEqual(state, emptyState());
  assert.equal(storageOk, true);
  assert.deepEqual(state.groups, []);
});

test("storage switched off: loading and saving say so and never throw", () => {
  const got = loadState(broken);
  assert.equal(got.storageOk, false);
  assert.deepEqual(got.state, emptyState());
  assert.equal(saveState(broken, got.state), false);
  assert.equal(loadState(null).storageOk, false);
});

test("save then load gives the same state; a broken stored value starts empty", () => {
  const store = memory();
  let s = addGroup(emptyState(), "4b · angielski", "Kids Can! 1", NOW);
  s = recordAssignment(s, { ...MADE, groupId: s.groups[0].id }, NOW);
  assert.equal(saveState(store, s), true);
  assert.deepEqual(loadState(store).state, s);
  store.setItem(STORE_KEY, "{not json");
  assert.deepEqual(loadState(store).state, emptyState());
});

test("an Assignment made again with the same id (Zmień: new date) updates its history entry, results kept", () => {
  let s = recordAssignment(emptyState(), MADE, NOW);
  s = addResults(s, [readPasted(OLA_LINK)], null, NOW).state;
  s = recordAssignment(s, { ...MADE, due: "2027-01-22" }, NOW);
  assert.equal(s.assignments.length, 1);
  assert.equal(s.assignments[0].due, "2027-01-22");
  assert.equal(s.assignments[0].results.length, 1);
  assert.equal(s.assignments[0].groupId, null, "Bez grupy by default");
});

test("Groups: new, rename, delete (its Assignments go to Bez grupy, nothing lost); move; group size as a number only", () => {
  let s = addGroup(emptyState(), "  4b · angielski ", "", NOW);
  const g = s.groups[0];
  assert.equal(g.name, "4b · angielski");
  s = renameGroup(s, g.id, "4c · angielski", "nowa grupa", NOW);
  assert.deepEqual([s.groups[0].name, s.groups[0].note], ["4c · angielski", "nowa grupa"]);
  s = recordAssignment(s, { ...MADE, groupId: g.id }, NOW);
  s = setSize(s, "k3x9q2ma", "14", NOW);
  assert.equal(s.assignments[0].size, 14);
  // the next Assignment of the Group starts with the same size
  s = recordAssignment(s, { ...MADE, assignmentId: "00000002", groupId: g.id }, NOW);
  assert.equal(s.assignments.find((a) => a.id === "00000002").size, 14);
  assert.equal(setSize(s, "k3x9q2ma", "", NOW).assignments[0].size, null);
  assert.equal(setSize(s, "k3x9q2ma", "abc", NOW).assignments[0].size, null);
  s = deleteGroup(s, g.id, NOW);
  assert.deepEqual(s.groups, []);
  assert.deepEqual(s.assignments.map((a) => a.groupId), [null, null]);
  const g2 = addGroup(s, "Korepetycje", "", NOW);
  assert.equal(moveAssignment(g2, "k3x9q2ma", g2.groups[0].id, NOW).assignments[0].groupId, g2.groups[0].id);
});

test("results: added to their Assignment by id; an unknown Assignment is made from the message, nobody re-enters anything", () => {
  let s = recordAssignment(emptyState(), MADE, NOW);
  const got = addResults(s, [readPasted(OLA_LINK), readPasted("Dzień dobry!")], null, NOW);
  assert.deepEqual(got.added, ["Ola K."]);
  assert.equal(got.unread, 1);
  s = got.state;
  const v = assignmentView(s.assignments[0]);
  assert.equal(v.table.rows[0].who, "Ola K.");
  assert.equal(v.counted, "wyniki: 1");
  assert.equal(assignmentView(setSize(s, "k3x9q2ma", "14", NOW).assignments[0]).counted, "wyniki: 1 z 14");

  const lost = addResults(emptyState(), [readPasted(OLA_LINK)], null, NOW).state;
  assert.equal(lost.assignments.length, 1);
  assert.equal(lost.assignments[0].id, "k3x9q2ma");
  assert.equal(lost.assignments[0].known, false);
  assert.equal(assignmentView(lost.assignments[0]).table.items.length, 5);
});

test("a text-only result (no id) joins the known Assignment of the same signature and due date", () => {
  const s = recordAssignment(emptyState(), MADE, NOW);
  const text = "Frazo: wynik Zadania\nZadanie: Pani Ania\nImię: Staś\nTermin: 15.01.2027\nStan na: 12.01.2027\nPoznane słowa: 1 z 5\n\n"
    + "sharpener: 10.01, samo, 0 błędów\npencil case: jeszcze nie było\nI have a red pencil: jeszcze nie było\nruler: jeszcze nie było\ndon't worry: jeszcze nie było";
  const got = addResults(s, [readPasted(text)], null, NOW).state;
  assert.equal(got.assignments.length, 1);
  assert.equal(got.assignments[0].results.length, 1);
});

test("Usuń wyniki and Wyczyść wszystko", () => {
  let s = addGroup(recordAssignment(emptyState(), MADE, NOW), "4b", "", NOW);
  s = addResults(s, [readPasted(OLA_LINK)], null, NOW).state;
  s = clearResults(s, "k3x9q2ma", NOW);
  assert.equal(s.assignments[0].results.length, 0);
  assert.equal(s.assignments.length, 1);
  assert.deepEqual(clearAll(s, NOW).groups, []);
  assert.deepEqual(clearAll(s, NOW).assignments, []);
});

test("itemNamesOf: the checked list's English in link order, repeats dropped as the encoder drops them", () => {
  const draft = [
    { status: "course", en: "pencil", course: { k: "w", id: 7 } },
    { status: "own", kind: "w", en: "sharpener", pl: "temperówka" },
    { status: "course", en: "a pencil", course: { k: "w", id: 7 } },
    { status: "own", kind: "w", en: "Sharpener", pl: "ostrzynka" },
    { status: "own", kind: "s", en: "I have a red pencil", pl: "Mam czerwony ołówek" },
  ];
  assert.deepEqual(itemNamesOf(draft), ["pencil", "sharpener", "I have a red pencil"]);
});

test("every change marks the state unsaved since its first change", () => {
  const s = addGroup(emptyState(), "4b", "", NOW);
  assert.equal(s.dirtySince, NOW);
  assert.equal(addGroup(s, "4c", "", "2027-01-11T00:00:00.000Z").dirtySince, NOW);
});
