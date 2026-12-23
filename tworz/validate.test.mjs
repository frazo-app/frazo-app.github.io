// Node tests of the Assignment page validator (teacher-module 05). Run: node --test tworz/
// Real page data from tworz/data (ticket 04). Parity with the Python checker of ticket 03 is in checker-parity.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { parseText } from "./validate.js";

const items = (text) => parseText(text).filter((l) => !l.stray).map((l) => [l.en, l.pl]);

test("dash, tab, =, :, | and a numbered list give the same items", () => {
  const want = [["pencil", "ołówek"], ["glue stick", "klej"], ["T-shirt", "koszulka"]];
  const lists = [
    "pencil - ołówek\nglue stick - klej\nT-shirt - koszulka",
    "pencil\tołówek\nglue stick\tklej\nT-shirt\tkoszulka",
    "pencil = ołówek\nglue stick = klej\nT-shirt = koszulka",
    "pencil: ołówek\nglue stick: klej\nT-shirt: koszulka",
    "pencil | ołówek\nglue stick | klej\nT-shirt | koszulka",
    "1. pencil - ołówek\n2. glue stick - klej\n3. T-shirt - koszulka",
    "- pencil – ołówek\n* glue stick — klej\n• T-shirt - koszulka",
    "| EN | PL |\n|---|---|\n| pencil | ołówek |\n| glue stick | klej |\n| T-shirt | koszulka |",
    "```\n**pencil** | ołówek\nglue stick | klej\nT-shirt | koszulka\n```",
  ];
  for (const text of lists) assert.deepEqual(items(text), want, text);
});

// ---------------------------------------------------------------- validate, with the real page data (ticket 04)

import { readFileSync, existsSync, readdirSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join, dirname } from "node:path";
import { makeData, validate, R, clean, blocked, addSentenceWords, dropAutoWords, fixRequest, mergeFix } from "./validate.js";

const here = dirname(fileURLToPath(import.meta.url));
const readJson = (p) => JSON.parse(readFileSync(join(here, p), "utf8"));
const DATA = makeData({
  course: readJson("data/course.json"),
  blocklist: readJson("data/blocklist.json"),
  functionWords: readJson("function-words.json"),
  vosk: gunzipSync(readFileSync(join(here, "data/vosk-known.txt.gz"))).toString("utf8"),
});
const one = (en, pl = "") => validate([{ en, pl }], DATA)[0];

test("schoolbag gets the split offer school bag", () => {
  const s = one("schoolbag", "tornister");
  assert.equal(s.status, "fix");
  assert.deepEqual(s.reasons, [R.voskSplit("schoolbag")]);
  assert.deepEqual(s.split, { word: "schoolbag", to: "school bag" });
});

test("Hogwarts is refused with the reason", () => {
  const s = one("Hogwarts");
  assert.equal(s.status, "fix");
  assert.ok(s.reasons.includes(R.NAME_FIRST), s.reasons.join("; "));
  assert.ok(one("I like Hogwarts", "lubię Hogwart").reasons.includes(R.NAME));
});

test("a word Vosk lacks with no split is refused with a hint", () => {
  const s = one("greengrocer's", "warzywniak");
  assert.deepEqual(s.reasons, [R.vosk("greengrocer's")]);
  assert.equal(s.split, null);
});

test("a 7-word sentence says skróć do 6 słów", () => {
  const s = one("My new pencil case is on desk", "mój nowy piórnik jest na biurku");
  assert.ok(s.reasons.includes("za długie (7 wyrazów): skróć do 6 słów"), s.reasons.join("; "));
});

test("z kursu only when the English is a course item's own text (ticket 22): synonyms and plurals are Own items", () => {
  // the child practises exactly the book's word: "hop" is not "jump", "ears" is not "ear", "tortoise" is not "turtle"
  for (const [en, pl] of [["hop", "skakać na jednej nodze"], ["ears", "uszy"], ["tortoise", "żółw"], ["papa", "tata"]]) {
    const s = one(en, pl);
    assert.deepEqual([s.status, s.course, s.kind], ["own", null, "w"], en);
    assert.deepEqual(one(en).reasons, [R.NO_PL], `${en} needs its Polish`);
  }
  const father = one("father");
  assert.deepEqual([father.status, father.course.en], ["course", "father"]); // a course word of its own: not "dad"
  assert.equal(one("dad").course.en, "dad");
  assert.equal(one("to run").course.en, "run"); // the leading a/an/the/to rule stays
  assert.equal(one("the pencil").course.en, "pencil");
  assert.equal(one("a hop", "skok").status, "own");
  // the dedupe is on the exact text: "jump" and "hop" are two lines, "jump" twice is a duplicate
  const st = validate([{ en: "jump" }, { en: "hop", pl: "skok" }, { en: "Jump" }], DATA);
  assert.deepEqual(st.map((x) => x.status), ["course", "own", "fix"]);
  assert.deepEqual(st[2].reasons, [R.DUP]);
  assert.ok(!JSON.stringify(readJson("data/course.json")).includes('"alt"'), "course.json carries no accepted-answer lists");
});

test("course items are z kursu without Polish; own items need Polish; shapes by length", () => {
  assert.equal(one("Pencil").status, "course");
  assert.equal(one("pencil").course.k, "w");
  assert.equal(one("my mum").course.k, "p");
  assert.equal(one("I like my cat.").course.k, "s");
  const own = one("sharpener", "temperówka");
  assert.deepEqual([own.status, own.kind], ["own", "w"]);
  assert.deepEqual(one("sharpener").reasons, [R.NO_PL]);
  const sent = one("I have got a sharpener", "mam temperówkę");
  assert.deepEqual([sent.status, sent.kind], ["own", "s"]);
  assert.ok(one("big red dog eats green apples", "duży pies je jabłka").reasons.includes(R.content(6)));
  assert.ok(one("abcdefghij abcdefghij abcdefghij", "x").reasons.includes(R.longEn(32)));
});

test("blocklist, duplicate, emoji; no item limit (ticket 21: the page splits a long list)", () => {
  assert.ok(one("cat", "kurwa").reasons.includes(R.BLOCKED));
  const dup = validate([{ en: "sharpener", pl: "a" }, { en: "Sharpener", pl: "b" }], DATA);
  assert.deepEqual(dup[1].reasons, [R.DUP]);
  assert.ok(validate([{ en: "sharpener", pl: "a", raw: "sharpener | a 🍦" }], DATA)[0].reasons.includes(R.EMOJI));
  const many = Array.from({ length: 41 }, (_, i) => ({ en: ["pencil", "dog", "cat"][i % 3] + " " + "abcdefghijklmnopqrst"[i % 20] + i, pl: "x" }));
  assert.ok(validate(many, DATA).every((s) => !s.reasons.some((r) => /pozycji/.test(r))));
  assert.equal(R.OVER, undefined);
});

test("a heading line (# Unit 1) is kept in place, has no status and is not an item", () => {
  const lines = parseText("```\n# Unit 1\npencil | ołówek\n## Unit 2: My family ##\naunt | ciocia\n#\n```");
  assert.deepEqual(lines.map((l) => [l.en, !!l.heading]), [["Unit 1", true], ["pencil", false], ["Unit 2: My family", true],
    ["aunt", false]]);
  const st = validate(lines, DATA);
  assert.deepEqual(st.map((s) => s.status), ["none", "course", "none", st[3].status]);
  assert.deepEqual(st[0].reasons, []);
  assert.equal(fixRequest(lines, st), null);
  // a fix answer keeps the headings of the list and adds none of its own
  const merged = mergeFix([{ id: 1, en: "Unit 1", pl: "", heading: true }, { id: 2, en: "glue stick", pl: "" }], [2],
    "# Unit 1\nglue stick | klej", () => 9);
  assert.deepEqual(merged.map((x) => [x.en, !!x.heading]), [["Unit 1", true], ["glue stick", false]]);
});

test("without the Vosk list a line waits (sprawdzam), it is not refused", () => {
  const noVosk = { ...DATA, vosk: null };
  assert.equal(validate([{ en: "sharpener", pl: "t" }], noVosk)[0].status, "pending");
  assert.equal(validate([{ en: "pencil" }], noVosk)[0].status, "course");
});

// ---------------------------------------------------------------- parity with scripts/agent/import_prompt_check.py (03)
// Needs the outer repo: FRAZO_OUTER_REPO=<checkout of the main repo>. Skipped without it.

const OUTER = process.env.FRAZO_OUTER_REPO;
const ANSWERS = OUTER && join(OUTER, ".scratch/teacher-module/import-prompt/answers");
const CHECKER_REASONS = new Set([R.NO_EN, R.NO_PL, R.EMOJI, R.NAME, R.DUP, R.BLOCKED, R.STRAY]);
const isCheckerReason = (r) => CHECKER_REASONS.has(r) || /^(za długie|za dużo ważnych|polski za długi)/.test(r);

function answerFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => d.isDirectory() ? answerFiles(join(dir, d.name))
    : d.name.endsWith(".txt") && !d.name.endsWith(".fix-request.txt") ? [join(dir, d.name)] : []);
}

test("the saved AI answers of 03 parse, and the checker's marks are the page's marks", { skip: !(ANSWERS && existsSync(ANSWERS)) && "FRAZO_OUTER_REPO not set" }, () => {
  const files = answerFiles(ANSWERS);
  assert.ok(files.length >= 5, "answers found");
  for (const f of files) {
    let out; // exit 1 = the answer fails the 03 pass bar, still a valid verdict list
    try {
      out = execFileSync("python", ["-I", join(OUTER, "scripts/agent/import_prompt_check.py"), "check", f, "--json",
        "--blocklist", join(here, "data/blocklist.json")], { encoding: "utf8" });
    } catch (e) {
      if (e.status !== 1) throw e;
      out = e.stdout;
    }
    const want = JSON.parse(out).verdicts;
    const lines = parseText(readFileSync(f, "utf8"));
    const got = validate(lines, DATA);
    assert.deepEqual(lines.map((l) => l.n), want.map((v) => v.n), `${f}: same lines`);
    want.forEach((v, i) => {
      const g = got[i];
      assert.equal(g.en, v.en, `${f}:${v.n} en`);
      assert.equal(g.status === "none", v.heading, `${f}:${v.n} heading`);
      const mine = g.reasons.filter(isCheckerReason);
      // the one allowed difference: the page knows the course, whose items bring their own Polish
      const theirs = g.status === "course" ? v.reasons.filter((r) => r !== R.NO_PL) : v.reasons;
      assert.deepEqual(mine, theirs, `${f}:${v.n} ${v.en}`);
    });
  }
});

test("function-words.json is the checker's list", { skip: !OUTER && "FRAZO_OUTER_REPO not set" }, () => {
  const out = execFileSync("python", ["-I", join(OUTER, "scripts/agent/import_prompt_check.py"), "function-words"], { encoding: "utf8" });
  assert.deepEqual(readJson("function-words.json"), JSON.parse(out));
});

test("the fix request is the checker's, byte for byte", { skip: !(ANSWERS && existsSync(ANSWERS)) && "FRAZO_OUTER_REPO not set" }, () => {
  const dir = join(ANSWERS, "synthetic");
  for (const name of readdirSync(dir).filter((n) => n.endsWith(".fix-request.txt"))) {
    const lines = parseText(readFileSync(join(dir, name.replace(".fix-request", "")), "utf8"));
    const want = readFileSync(join(dir, name), "utf8").replace(/\r\n/g, "\n").trimEnd();
    // the checker knows no Vosk list: compare on the checker's reasons only
    const st = validate(lines, DATA).map((s) => ({ ...s, reasons: s.reasons.filter(isCheckerReason) }));
    assert.equal(fixRequest(lines, st), want, name);
  }
});

// ---------------------------------------------------------------- vectors.json of 02 (blocklist rule, limits, shapes)

const VECTORS = OUTER && join(OUTER, ".scratch/teacher-module/vectors.json");
const decText = (raw) => clean(decodeURIComponent(raw.replace(/_/g, " ")));

test("vectors.json: every BLOCKLISTED link has a blocked text, every accepted Own item none; limits and shapes", { skip: !(VECTORS && existsSync(VECTORS)) && "FRAZO_OUTER_REPO not set" }, () => {
  const v = JSON.parse(readFileSync(VECTORS, "utf8"));
  const data = makeData({ course: { items: [] }, blocklist: { blocklist: v.blocklist }, functionWords: readJson("function-words.json") });
  let n = 0;
  for (const c of v.links.filter((x) => x.link.includes("v=2"))) {
    const query = c.link.split("?").pop();
    const q = new URLSearchParams(query);
    const texts = [q.get("t") ?? ""];
    const own = [];
    for (const part of (("&" + query).match(/&i=([^&]*)/)?.[1] ?? "").split("~")) {
      const f = part.split(".");
      if (f.length !== 3) continue;
      let en, pl;
      try { en = decText(f[1]); pl = decText(f[2]); } catch { continue; }
      texts.push(en, pl);
      own.push({ kind: f[0], en, pl });
    }
    if (c.refused === "BLOCKLISTED") {
      assert.ok(texts.some((t) => blocked(t, v.blocklist)), c.name); n++;
    } else if (c.decoded) {
      assert.ok(!texts.some((t) => blocked(t, v.blocklist)), c.name); n++;
    }
    const st = validate(own, data);
    if (c.refused === "ITEM_TOO_LONG") { assert.ok(st.some((s) => s.reasons.some((r) => /za długi/.test(r))), c.name); n++; }
    if (c.refused === "BAD_SHAPE") {
      // the page has no kind to get wrong: it gives the shape by length, and refuses 7 words
      assert.ok(st.some((s) => s.kind !== { w: "w", s: "s" }[own[st.indexOf(s)].kind] || s.reasons.some((r) => /za długie/.test(r))), c.name); n++;
    }
  }
  assert.ok(n > 20, `vectors used: ${n}`);
});

// ---------------------------------------------------------------- card or tiles (ticket 23, D38)

test("an Own item is a card or tiles by the shape table", () => {
  for (const [en, shape] of [["pencil case", "card"], ["sharpener", "card"], ["glue stick", "card"], ["catch a ball", "tiles"],
    ["don't worry", "tiles"], ["Don’t worry!", "tiles"], ["I like cats", "tiles"], ["red apple", "tiles"],
    ["red apples", "tiles"], ["pencil cases", "card"], ["yes I do", "card"],
    ["The rabbit is fast", "tiles"]]) {
    const s = one(en, "polski");
    assert.deepEqual([en, s.status, s.shape], [en, "own", shape]);
  }
  assert.equal(one("pencil").shape, null, "a course item keeps the shape the course gives it");
});

// ---------------------------------------------------------------- a sentence and its words (ticket 23, D38)

let nextId = 100;
const newId = () => ++nextId;

test("a sentence alone is accepted; its words off the list are only offered", () => {
  const s = one("The rabbit is fast", "Królik jest szybki");
  assert.equal(s.status, "own");
  assert.deepEqual(s.reasons, []);
  assert.deepEqual(s.missing, ["rabbit", "fast"]);
  const list = validate([{ en: "pencil case", pl: "piórnik" }, { en: "I have got a pencil case.", pl: "Mam piórnik." }], DATA);
  assert.deepEqual(list[1].missing, ["have"], "a word pair on the list is one unit");
  assert.deepEqual(one("I've got two sandwiches.", "Mam dwie kanapki.").missing, ["two", "sandwich"]);
});

test("the author adds a sentence's words: right before it, once, the rest of the list as it was", () => {
  const list = [{ id: 1, en: "ruler", pl: "" }, { id: 2, en: "The rabbit is fast", pl: "Królik jest szybki" }, { id: 3, en: "desk", pl: "" }];
  const out = addSentenceWords(list, 2, DATA, newId);
  assert.deepEqual(out.map((e) => e.en), ["ruler", "rabbit", "fast", "The rabbit is fast", "desk"]);
  assert.deepEqual(validate(out, DATA)[3].missing, []);
  assert.deepEqual(addSentenceWords(out, 2, DATA, newId), out);
});

test("a draft saved before ticket 23 opens without the words the page had added; touched ones stay", () => {
  const sent = { id: 1, en: "I have got a pencil case.", pl: "Mam piórnik.", dismissed: ["have"] };
  const auto = (id, en, pl = "") => ({ id, en, pl, origin: "sentence", parent: 1 });
  const out = dropAutoWords([auto(2, "pencil"), auto(3, "case", "futerał"), auto(4, "ruler"), sent, { id: 5, en: "desk", pl: "" }], DATA);
  assert.deepEqual(out.map((e) => e.en), ["case", "ruler", "I have got a pencil case.", "desk"]);
});

// ---------------------------------------------------------------- fix by request (D34)

const COUSIN = { id: 3, en: "My cousin plays on the big swing in the park", pl: "Mój kuzyn bawi się na dużej huśtawce w parku" };

test("a pasted fix replaces exactly the requested lines: same English first, then in order when the counts agree", () => {
  const entries = [{ id: 1, en: "pencil", pl: "" }, { id: 2, en: "frisbee", pl: "" }, COUSIN, { id: 4, en: "doctor", pl: "lekarz" }];
  const fix = "```\nmy cousin is on the swing | mój kuzyn jest na huśtawce\nfrisbee | frisbee\n```";
  const out = mergeFix(entries, [2, 3], fix, newId);
  assert.deepEqual(out.map((e) => [e.en, e.pl]), [
    ["pencil", ""], ["frisbee", "frisbee"], ["my cousin is on the swing", "mój kuzyn jest na huśtawce"], ["doctor", "lekarz"]]);
  assert.deepEqual(out.map((e) => e.origin ?? null), [null, "fix", "fix", null]);
  assert.deepEqual(out.map((e) => e.id), [1, 2, 3, 4], "replaced lines keep their place and id");
});

test("a pasted fix with more or fewer unmatched lines than requested never overwrites by position: they are added and marked", () => {
  const extra = "```\nmy cousin is on the swing | mój kuzyn jest na huśtawce\nfrisbee | frisbee\nslide | zjeżdżalnia\n```";
  const a = mergeFix([{ id: 2, en: "frisbee", pl: "" }, COUSIN], [2, 3], extra, newId);
  assert.deepEqual(a.map((e) => [e.en, e.origin ?? null]), [["frisbee", "fix"], [COUSIN.en, null],
    ["my cousin is on the swing", "fix-extra"], ["slide", "fix-extra"]]);
  // requested [A, B, C]; the chat drops A and shortens B and C: B' must not land on A
  const entries = [
    { id: 1, en: "glue stick", pl: "" },
    { id: 2, en: "My new pencil case is on the big desk", pl: "Mój piórnik" },
    { id: 3, en: "My sister has got a very big red bag", pl: "Moja siostra ma torbę" },
  ];
  const fix = "```\nmy pencil case is here | mój piórnik jest tutaj\nmy sister has a red bag | moja siostra ma czerwoną torbę\n```";
  const out = mergeFix(entries, [1, 2, 3], fix, newId);
  assert.deepEqual(out.slice(0, 3), entries, "the requested lines stay as they were");
  assert.deepEqual(out.slice(3).map((e) => [e.en, e.origin]), [["my pencil case is here", "fix-extra"],
    ["my sister has a red bag", "fix-extra"]]);
});

// ---------------------------------------------------------------- the Import prompt states the limits the page marks

test("import-prompt.txt states the English and Polish length limits the page marks, asks for every word and the headings", async () => {
  const { MAX_EN, MAX_PL, MAX_WORDS } = await import("./validate.js");
  const prompt = readFileSync(join(here, "import-prompt.txt"), "utf8");
  assert.match(prompt, new RegExp(`[Aa]ngielski[^\n]*najwyżej ${MAX_EN} znaków`));
  assert.match(prompt, new RegExp(`[Pp]olski[^\n]*najwyżej ${MAX_PL}`));
  assert.match(prompt, new RegExp(`najwyżej ${MAX_WORDS} słów`));
  assert.doesNotMatch(prompt, /40 linii|pierwsze 40/, "no cut at 40 (ticket 21)");
  assert.match(prompt, /wszystkie słówka/);
  assert.match(prompt, /# Unit 1/);
  assert.match(prompt, /ears/, "the printed form stays (no singular)");
  assert.match(prompt, /Pomiń też nazwy tematów i gramatyki/, "a real chat listed 'possessive 's' (ticket 25)");
  assert.match(prompt, /like = lubić, carrots = marchewki/, "the words of a sentence come with their Polish (D42)");
  assert.match(prompt, /krótkie zdania/, "it asks for the pattern sentences too");
  assert.match(prompt, /Krótkie odpowiedzi [^\n]*pomiń/, "Yes, it is. and Yes, she is. share one Polish: not derivable");
});

test("a sentence's third column gives the Polish of its words when they are added (D42)", () => {
  let n = 100;
  const newId = () => n++;
  const lines = parseText("The dragon likes wizards. | Smok lubi czarodziejów. | dragon = smok, wizards = czarodzieje.\na dragon | smok | x\npen | długopis | y");
  assert.equal(lines[0].pl, "Smok lubi czarodziejów.");
  assert.deepEqual(lines[0].gloss, [["dragon", "smok"], ["wizards", "czarodzieje"]]);
  assert.equal(lines[2].gloss, undefined, "a third column without = is dropped");
  const list = [{ id: 1, en: lines[0].en, pl: lines[0].pl, gloss: lines[0].gloss }, { id: 2, en: "The wizards are scary", pl: "Czarodzieje są straszni" }];
  const out = addSentenceWords(list, 1, DATA, newId);
  assert.equal(out.find((e) => e.en === "dragon").pl, "smok");
  assert.equal(out.find((e) => e.en === "wizards").pl, "czarodzieje");
  const other = addSentenceWords(list, 2, DATA, newId);
  assert.equal(other.find((e) => e.en === "wizards").pl, "czarodzieje", "from another sentence's column");
  assert.equal(other.find((e) => e.en === "scary").pl, "", "no translation given: the author types it");
  const fixed = mergeFix(list, [1], "The dragon likes wizards | Smok lubi czarodziejów", newId);
  assert.deepEqual(fixed[0].gloss, list[0].gloss, "a fix without the column keeps the old one");
});

test("words that mean one thing together are added together: thank you, get up, ice cream", () => {
  const missing = (en, gloss) => validate([{ en, pl: "x", gloss }], DATA)[0].missing;
  assert.deepEqual(missing("I'm fine, thank you."), ["fine", "thank you"]);
  assert.deepEqual(missing("Excuse me, is this your dog?"), ["excuse me", "dog"]);
  assert.deepEqual(missing("I like ice cream very much").slice(0, 2), ["like", "ice cream"]);
  assert.deepEqual(missing("I get up early", [["get up", "wstawać"], ["early", "wcześnie"]]), ["get up", "early"]);
  assert.deepEqual(missing("Can you give me the ball?"), ["give", "ball"], "a course phrase is not a word");
  let n = 10;
  const out = addSentenceWords([{ id: 1, en: "I get up early", pl: "Wstaję wcześnie", gloss: [["get up", "wstawać"]] }], 1, DATA, () => n++);
  assert.equal(out.find((e) => e.en === "get up").pl, "wstawać");
  const thanks = addSentenceWords([{ id: 1, en: "I'm fine, thank you.", pl: "Dobrze, dziękuję.", gloss: [["fine", "dobrze"]] }], 1, DATA, () => n++);
  assert.deepEqual(validate(thanks, DATA).map((s) => s.status), ["own", "course", "own"]);
});
