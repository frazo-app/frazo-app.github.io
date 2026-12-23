// The Assignment link encoder (teacher-module 06) against the shared vectors of 02 (formats.md is normative).
// Needs the outer repo for vectors.json: FRAZO_OUTER_REPO=<checkout of the main repo>. Skipped without it.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { encode, decode, MAX_ITEMS, QR_MAX_LINK, toAssignmentItems, chooseId, itemsKey, defaultDue, newAssignmentId } from "./link.js";

const OUTER = process.env.FRAZO_OUTER_REPO;
const VECTORS = OUTER && join(OUTER, ".scratch/teacher-module/vectors.json");
const vec = VECTORS && existsSync(VECTORS) ? JSON.parse(readFileSync(VECTORS, "utf8")) : null;
const skip = !vec && "FRAZO_OUTER_REPO not set";

test("vectors.json links: decode gives the decoded value or the refusal, encode(decoded) is the link byte for byte", { skip }, () => {
  let canonical = 0;
  for (const v of vec.links) {
    const want = "refused" in v ? { refused: v.refused } : v.decoded;
    assert.deepEqual(decode(v.link, vec.blocklist), want, `decode: ${v.name}`);
    if (v.canonical && !("refused" in v)) {
      assert.deepEqual(encode(v.decoded, vec.blocklist), { link: v.link }, `encode: ${v.name}`);
      canonical++;
    }
  }
  assert.ok(canonical >= 5, `only ${canonical} canonical vectors`);
});

test("vectors.json encode: inputs give the expected link or refusal", { skip }, () => {
  for (const v of vec.encode) {
    const want = "refused" in v ? { refused: v.refused } : { link: v.link };
    assert.deepEqual(encode(v.input, vec.blocklist), want, v.name);
  }
});

// ---------------------------------------------------------------- round trip of random lists

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}
const EN_CHARS = "abcdefghijklmnopqrstuvwxyzABCXYZ'-.?!,";
const PL_CHARS = "abcdeęółśążźćńłABCŻŁ'-.?!,~_%";
function wordOf(r, chars, max) {
  let w = "";
  const n = 1 + Math.floor(r() * max);
  for (let i = 0; i < n; i++) w += chars[Math.floor(r() * chars.length)];
  return w;
}
function textOf(r, chars, words, maxLen) {
  for (;;) {
    const t = Array.from({ length: words }, () => wordOf(r, chars, 5)).join(" ");
    if ([...t].length <= maxLen) return t;
  }
}

test("decode(encode(x)) = x for 200 random lists", () => {
  const r = rng(6);
  for (let n = 0; n < 200; n++) {
    const items = [];
    const seen = new Set();
    const count = 1 + Math.floor(r() * MAX_ITEMS);
    while (items.length < count) {
      const roll = r();
      let it;
      if (roll < 0.4) {
        it = { source: "course", kind: ["word", "phrase", "sentence"][Math.floor(r() * 3)], id: 1 + Math.floor(r() * (r() < 0.1 ? 2 ** 53 - 2 : 5000)) };
      } else {
        const sentence = roll > 0.8;
        const words = sentence ? 4 + Math.floor(r() * 3) : 1 + Math.floor(r() * 3);
        it = { source: "own", kind: sentence ? "sentence" : "word", en: textOf(r, EN_CHARS, words, 30), pl: textOf(r, PL_CHARS, 1 + Math.floor(r() * 4), 40) };
      }
      const key = it.source === "course" ? `${it.kind}${it.id}` : `own${it.kind}${it.en.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push(it);
    }
    const a = { assignmentId: newAssignmentId(), due: "2027-0" + (1 + Math.floor(r() * 9)) + "-1" + Math.floor(r() * 9), signature: textOf(r, PL_CHARS, 1 + Math.floor(r() * 3), 60), items };
    const got = encode(a, []);
    assert.ok(got.link, `list ${n} refused: ${got.refused}`);
    assert.deepEqual(decode(got.link, []), { version: 2, ...a }, `list ${n}`);
  }
});

test("151 distinct items are refused, 150 are not", () => {
  const items = (n) => Array.from({ length: n }, (_, i) => ({ source: "course", kind: "word", id: i + 1 }));
  const a = { assignmentId: "abcd1234", due: "2027-01-15", signature: "Mama" };
  assert.ok(encode({ ...a, items: items(150) }, []).link);
  assert.deepEqual(encode({ ...a, items: items(151) }, []), { refused: "TOO_MANY_ITEMS" });
});

test("a blocklisted signature is refused, without the link", () => {
  const got = encode({ assignmentId: "abcd1234", due: "2027-01-15", signature: "Pani Paskudna", items: [{ source: "course", kind: "word", id: 1 }] }, ["paskud*"]);
  assert.deepEqual(got, { refused: "BLOCKLISTED" });
});

// ---------------------------------------------------------------- what the page needs around the encoder

test("the checked list of 05 becomes Assignment items: course by kind and id, own by its shape", () => {
  const draft = [
    { status: "course", course: { id: 48, k: "w", en: "ruler" }, en: "ruler", pl: "" },
    { status: "course", course: { id: 82, k: "p", en: "good morning" }, en: "Good morning", pl: "dzień dobry" },
    { status: "own", kind: "w", en: "pencil case", pl: "piórnik" },
    { status: "own", kind: "s", en: "I like my cat", pl: "lubię mojego kota" },
  ];
  assert.deepEqual(toAssignmentItems(draft), [
    { source: "course", kind: "word", id: 48 },
    { source: "course", kind: "phrase", id: 82 },
    { source: "own", kind: "word", en: "pencil case", pl: "piórnik" },
    { source: "own", kind: "sentence", en: "I like my cat", pl: "lubię mojego kota" },
  ]);
});

test("the Assignment id: new when nothing was sent; kept for a new date or signature; new when the items change", () => {
  const items = [{ source: "course", kind: "word", id: 48 }];
  const other = [{ source: "course", kind: "word", id: 49 }];
  const make = () => "new00001";
  assert.equal(chooseId(null, items, make), "new00001");
  const sent = { assignmentId: "kept0001", itemsKey: itemsKey(items) };
  assert.equal(chooseId(sent, items, make), "kept0001");
  assert.equal(chooseId(sent, other, make), "new00001");
  // the same list in another order is another Assignment (the order is the lesson order)
  assert.notEqual(itemsKey([...items, ...other]), itemsKey([...other, ...items]));
  // own items are the same item whatever the case of the English (D27)
  assert.equal(itemsKey([{ source: "own", kind: "word", en: "Ruler", pl: "linijka" }]),
    itemsKey([{ source: "own", kind: "word", en: "ruler", pl: "linijka" }]));
});

test("an Assignment id is 8 of 0-9a-z, random", () => {
  const ids = new Set(Array.from({ length: 50 }, newAssignmentId));
  assert.equal(ids.size, 50);
  for (const id of ids) assert.match(id, /^[0-9a-z]{8}$/);
});

test("the due date defaults to a week ahead, in local time", () => {
  assert.equal(defaultDue(new Date(2027, 0, 28, 23, 30)), "2027-02-04");
  assert.equal(defaultDue(new Date(2028, 1, 25, 0, 5)), "2028-03-03");
});

test("the QR limit is the one 02 measured: the typical 12-item link fits, 40 realistic Own words do not", { skip }, () => {
  const len = (name) => vec.links.find((v) => v.name.includes(name)).link.length;
  assert.ok(len("typical") <= QR_MAX_LINK);
  assert.ok(len("40 realistic") > QR_MAX_LINK);
});

// ---------------------------------------------------------------- ticket 24 (D39): one list = one Assignment, at most 150

import { tooMany, lastSent } from "./link.js";

test("over 150 distinct items the page says so and never offers to divide the list", () => {
  const items = (n) => Array.from({ length: n }, (_, i) => ({ source: "course", kind: "word", id: i + 1 }));
  assert.equal(tooMany(items(150)), null);
  assert.equal(tooMany([...items(150), ...items(3)]), null, "a repeat does not count");
  assert.equal(tooMany(items(151)), "Na liście jest 151 pozycji, a Zadanie mieści najwyżej 150. Usuń 1 pozycję.");
  assert.equal(tooMany(items(172)), "Na liście są 172 pozycje, a Zadanie mieści najwyżej 150. Usuń 22 pozycje.");
});

test("the last link sent is read from every saved shape: one object, one part, the parts of a divided list", () => {
  const one = { assignmentId: "abcd1234", itemsKey: "[]" };
  assert.deepEqual(lastSent(one), one);
  assert.deepEqual(lastSent([one]), one);
  assert.equal(lastSent([one, { assignmentId: "abcd1235", itemsKey: "[1]" }]), null, "no single link had that list");
  for (const none of [null, undefined, [], "x", {}]) assert.equal(lastSent(none), null);
});

// The founder's Picture dictionary (6 photos, Units 1-6, 73 lines; ticket 21): every line gets a status, the list
// is one Assignment with a link too long for a code, and the reference decoder accepts it.
import { execFileSync } from "node:child_process";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { makeData, validate, parseText } from "./validate.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const PICDICT = OUTER && join(OUTER, ".scratch/teacher-module/import-prompt/answers/synthetic/synthetic-picdict.txt");

/** The link of a saved chat answer, as the page makes it. */
function answerLink(text) {
  const json = (p) => JSON.parse(readFileSync(join(HERE, p), "utf8"));
  const data = makeData({ course: json("data/course.json"), blocklist: json("data/blocklist.json"),
    functionWords: json("function-words.json"), vosk: gunzipSync(readFileSync(join(HERE, "data/vosk-known.txt.gz"))).toString("utf8") });
  const lines = parseText(text);
  const statuses = validate(lines, data);
  const items = toAssignmentItems(lines.map((l, i) => ({ ...l, ...statuses[i] })).filter((x) => x.status === "course" || x.status === "own"));
  return { lines, statuses, items, link: encode({ assignmentId: "picdict0", due: "2027-01-15", signature: "Pani Ania", items }, []).link };
}

test("the Picture dictionary answer: every line a status, one Assignment, a link the reference decoder accepts", { skip: !(PICDICT && existsSync(PICDICT)) && "FRAZO_OUTER_REPO not set" }, () => {
  const { lines, statuses, items, link } = answerLink(readFileSync(PICDICT, "utf8"));
  assert.equal(lines.length, 79);
  assert.deepEqual(lines.filter((l) => l.heading).map((l) => l.en), ["Unit 1", "Unit 2", "Unit 3", "Unit 4", "Unit 5", "Unit 6"]);
  assert.ok(statuses.every((s) => ["course", "own", "none"].includes(s.status)), "every line checked, none to fix");
  assert.ok(lines.some((l) => l.en === "ears") && lines.some((l) => l.en === "burgers"), "plurals as printed");
  assert.equal(items.length, 73);
  const got = JSON.parse(execFileSync("python", ["-I", join(OUTER, "scripts/agent/assignment_link.py"), "decode", link], { encoding: "utf8" }));
  assert.equal(got.refused, undefined, got.refused);
  // ticket 22: "hop" is an Own item of its own, not the course word "jump"; each line is one item in the link
  const distinct = new Set(items.map((it) => (it.source === "course" ? it.kind + it.id : it.en.toLowerCase())));
  assert.equal(got.items.length, distinct.size);
  assert.equal(got.signature, "Pani Ania");
});
