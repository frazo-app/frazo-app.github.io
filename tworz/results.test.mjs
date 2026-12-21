// The result message reader (teacher-module 07) against the shared vectors of 02 (formats.md 5.2, 5.3 are normative),
// and the Group's table built from real-looking pasted messages. Needs the outer repo for vectors.json:
// FRAZO_OUTER_REPO=<checkout of the main repo>; the vector tests skip without it.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { decodeResult, readMessage, readPasted, splitMessages, resultTable } from "./results.js";

const OUTER = process.env.FRAZO_OUTER_REPO;
const VECTORS = OUTER && join(OUTER, ".scratch/teacher-module/vectors.json");
const vec = VECTORS && existsSync(VECTORS) ? JSON.parse(readFileSync(VECTORS, "utf8")) : null;
const skip = !vec && "FRAZO_OUTER_REPO not set";

test("vectors.json results: every result link decodes, every message reads as the vector says", { skip }, () => {
  let links = 0;
  for (const v of vec.results) {
    if ("link" in v) {
      assert.deepEqual(decodeResult(v.link.split("#r=")[1]), v.decoded, `decode: ${v.name}`);
      links++;
    }
    assert.deepEqual(readMessage(v.text), v.read, `read: ${v.name}`);
  }
  assert.ok(links >= 3 && vec.results.length >= 6);
});

test("a bad result link is refused, never guessed", () => {
  for (const bad of ["3~k3x9q2ma~20270115~20270116~s20270110", "2~K3X9Q2MA~20270115~20270116~x", "2~~20270230~20270116~x",
    "2~~20270115~20270116~q", "2~~20270115~20270116~x~1", "2~~20270115~20270116~s20270110~1.1", "2~~20270115~20270116~",
    "2~~20270115~20270116~s20270110.s20270110.s20270110.s20270110~1.2.3.4", "2~~20270115~20270116~s202701100"]) {
    assert.deepEqual(decodeResult(bad), { refused: "BAD_RESULT" }, bad);
  }
  assert.deepEqual(readMessage("Dzień dobry, Ola zrobiła zadanie!"), { refused: "NOT_A_RESULT" });
});

// Three real-looking messages of one Assignment, pasted at once: Ola's full message, Franek's copied out of Librus
// (quoted, a line break inside the link, curly quotes), and a message that is only the link (a parent deleted the rest).
const OLA = `Frazo: wynik Zadania
Zadanie: Pani Ania
Imię: Ola K.
Termin: 15.01.2027
Stan na: 16.01.2027
Poznane słowa: 4 z 5

sharpener: 10.01, samo, 0 błędów
pencil case: 11.01, z podpowiedzią, 2 błędy
I have a red pencil: 16.01, ostatnio z błędem, 1 błąd, po terminie
ruler: jeszcze nie było
don't worry: 12.01, jeszcze bez odpowiedzi, 0 błędów

Do sprawdzenia na lekcji: pencil case, I have a red pencil, don't worry

https://frazo-app.github.io/tworz/#r=2~k3x9q2ma~20270115~20270116~s20270110.h202701112.b202701161.x.n20270112~2.3.5`;

const FRANEK_LIBRUS = `> „Frazo: wynik Zadania
> Zadanie: Pani Ania
> Imię: Franek
> Termin: 15.01.2027
> Stan na: 14.01.2027
> Poznane słowa: 5 z 5
>
> sharpener: 08.01, samo, 0 błędów
> pencil case: 09.01, samo, 1 błąd
> I have a red pencil: 12.01, z podpowiedzią, 3 błędy
> ruler: 13.01, ostatnio z błędem, 4 błędy
> don't worry: 10.01, samo, 0 błędów
>
> Do sprawdzenia na lekcji: ruler, I have a red pencil, pencil case
>
> https://frazo-app.github.io/tworz/#r=2~k3x9q2ma~20270115~20270114~s20270108.s202701091.h20270112
> 3.b202701134.s20270110~4.3.2”`;

const LINK_ONLY = "https://frazo-app.github.io/tworz/#r=2~k3x9q2ma~20270115~20270113~s20270110.x.x.b202701112.x~4";

const KNOWN = { assignmentId: "k3x9q2ma", signature: "Pani Ania", due: "2027-01-15",
  items: ["sharpener", "pencil case", "I have a red pencil", "ruler", "don't worry"] };

test("splitMessages: one paste of several messages gives one message each, the link-only one too", () => {
  const parts = splitMessages(`${OLA}\n\n${FRANEK_LIBRUS}\n\n${LINK_ONLY}`);
  assert.equal(parts.length, 3);
  assert.match(parts[0], /Imię: Ola K\./);
  assert.match(parts[1], /Imię: Franek/);
  assert.equal(parts[2].trim(), LINK_ONLY);
});

test("three real-looking messages give the Group's table", () => {
  // Franek's link was cut after a whole state, so it decodes as 3 items: "Poznane słowa: 5 z 5" says it is cut
  const reads = splitMessages(`${OLA}\n\n${FRANEK_LIBRUS}\n\n${LINK_ONLY}`).map(readPasted);
  assert.deepEqual(reads.map((r) => r.read.source), ["link", "text", "link"]);
  const t = resultTable(KNOWN, reads);
  assert.deepEqual(t.rows.map((r) => [r.who, r.met, r.all, r.hardest, r.today, r.late]), [
    ["Franek", 5, 5, ["ruler", "I have a red pencil", "pencil case"], "2027-01-14", false],
    ["Ola K.", 4, 5, ["pencil case", "I have a red pencil", "don't worry"], "2027-01-16", true],
    [null, 2, 5, ["ruler"], "2027-01-13", false],
  ]);
  // three items are in two children's hardest each; the misses of all children order them (6, 4, 3)
  assert.deepEqual(t.hardest.map((h) => [h.name, h.children]), [["ruler", 2], ["I have a red pencil", 2], ["pencil case", 2]]);
});

test("the same child twice: the newer message replaces the older; the same message twice changes nothing", () => {
  const older = OLA.replace("Stan na: 16.01.2027", "Stan na: 12.01.2027").replace("20270116~s", "20270112~s");
  const reads = [OLA, older, OLA].map(readPasted);
  const t = resultTable(KNOWN, reads);
  assert.equal(t.rows.length, 1);
  assert.equal(t.rows[0].today, "2027-01-16");
  assert.equal(resultTable(KNOWN, [readPasted(LINK_ONLY), readPasted(LINK_ONLY)]).rows.length, 1);
});

test("an Assignment this browser does not know: the items come from the message's own lines, else by position", () => {
  const t = resultTable(null, [readPasted(OLA)]);
  assert.deepEqual(t.items, ["sharpener", "pencil case", "I have a red pencil", "ruler", "don't worry"]);
  assert.deepEqual(t.rows[0].hardest, ["pencil case", "I have a red pencil", "don't worry"]);
  const bare = resultTable(null, [readPasted(LINK_ONLY)]);
  assert.deepEqual(bare.items, ["pozycja 1", "pozycja 2", "pozycja 3", "pozycja 4", "pozycja 5"]);
  assert.deepEqual(bare.rows[0].hardest, ["pozycja 4"]);
});
