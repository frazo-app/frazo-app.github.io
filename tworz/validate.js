// The Assignment page validator (teacher-module 05; D8, D20, D23, D25, D26, D34, D35). Pure functions, no DOM, no
// network: the page (app.js) and the Node tests import the same module.
//
// Contract: it reads a pasted answer exactly as scripts/agent/import_prompt_check.py (ticket 03) does, and marks a line
// for the same reasons; on top it knows what the checker cannot: the course (tworz/data/course.json, "z kursu"), the
// Vosk known-word list (tworz/data/vosk-known.txt.gz) with split suggestions, the blocklist (tworz/data/blocklist.json)
// and the sentence's content words (D26). Limits are formats.md 3.3 (scripts/agent/assignment_link.py). The page only
// refuses what the app would refuse or fail on; it never decides what the app decides. There is no item limit here: the
// send step checks it (link.js MAX_ITEMS; one list is one Assignment, D39). A heading line ("# Unit 1") is never an item.
// A sentence needs no word on the list (D38): the words it has beyond the list are only offered.

export const MAX_EN = 30;
export const MAX_PL = 40;
export const MAX_WORDS = 6; // OWN_SENTENCE_WORDS[1]
export const MAX_WORD_CARD = 3; // OWN_WORD_WORDS[1]
export const MAX_CONTENT_WORDS = 4; // D25

// ---------------------------------------------------------------- reasons (Polish, as on the canvas and in the checker)

export const R = {
  NO_EN: "brak angielskiego",
  NO_PL: "brak polskiego",
  EMOJI: "emoji: usuń",
  NAME: "imię: usuń imiona",
  DUP: "powtórka: usuń",
  BLOCKED: "niedozwolone słowo",
  STRAY: "to nie jest linia EN | PL",
  // page only (the checker knows no course, no Vosk list)
  NAME_FIRST: "imię? usuń imiona, a zwykłe słowo napisz małą literą",
  longWords: (n) => `za długie (${n} wyrazów): skróć do ${MAX_WORDS} słów`,
  content: (n) => `za dużo ważnych słów (${n}): zostaw ${MAX_CONTENT_WORDS}`,
  longEn: (n) => `za długie (${n} znaków): skróć do ${MAX_EN}`,
  longPl: (n) => `polski za długi (${n} znaków): skróć do ${MAX_PL}`,
  voskSplit: (w) => `aplikacja nie zna „${w}”`,
  vosk: (w) => `aplikacja nie rozpozna słowa „${w}”: zamień je albo usuń`,
};

// Reasons the fix request leaves out: nothing to repair in the chat, the page drops these lines itself.
const NOT_FIXABLE = new Set([R.DUP]);

// ---------------------------------------------------------------- text (formats.md section 1, assignment_link.clean)

/** NFC, curly single quotes -> ', format chars (Cf) dropped, Cc/Zs/Zl/Zp runs -> one space, ends trimmed. */
export function clean(s) {
  s = String(s ?? "").normalize("NFC");
  let out = "";
  let gap = false;
  for (const ch of s) {
    if (/\p{Cf}/u.test(ch)) continue;
    if (/[\p{Cc}\p{Zs}\p{Zl}\p{Zp}]/u.test(ch)) { gap = true; continue; }
    const c = ch === "‘" || ch === "’" ? "'" : ch;
    if (gap && out) out += " ";
    gap = false;
    out += c;
  }
  return out;
}

/** Characters = Unicode code points of the cleaned text. */
export const length = (s) => [...s].length;

export function isEmoji(ch) {
  const o = ch.codePointAt(0);
  return /\p{So}/u.test(ch) || (o >= 0x1f000 && o <= 0x1faff) || (o >= 0x2600 && o <= 0x27bf)
    || o === 0xfe0f || o === 0x200d || o === 0x20e3;
}
export const hasEmoji = (s) => [...s].some(isEmoji);
export const stripEmoji = (s) => [...s].filter((c) => !isEmoji(c)).join("");

export const words = (en) => en.split(" ").filter(Boolean);

// ---------------------------------------------------------------- reading a pasted answer (the checker's read_line)

const SKIP = /^\s*(```.*|\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?)\s*$/;
const LEAD = /^\s*(?:\d{1,3}\s*[.)]\s+|[-*•·]\s+)/;
const DECOR = /\*\*|__|`/g;
const HEADING = /^#{1,6}\s*(.*?)[\s#]*$/;
const SEPARATORS = ["|", "\t", " - ", " – ", " — ", "=", ":"];
const HEADER_WORDS = new Set(["en", "pl", "english", "polish", "polski", "angielski", "angielskie", "polskie", "słowo",
  "slowo", "word", "words", "słówko", "słówka", "znaczenie", "tłumaczenie", "translation", "zdanie", "sentence"]);

function splitLine(text) {
  for (const sep of SEPARATORS) {
    const k = text.indexOf(sep);
    if (k >= 0) return [text.slice(0, k), text.slice(k + sep.length), true];
  }
  return [text, "", false];
}

function stripChars(s, chars) {
  let a = 0;
  let b = s.length;
  while (a < b && chars.includes(s[a])) a++;
  while (b > a && chars.includes(s[b - 1])) b--;
  return s.slice(a, b);
}

/**
 * One answer line -> {n, raw, en, pl, stray}, or {n, raw, en: the title, pl: "", stray: false, heading: true} for a
 * heading ("# Unit 1", ticket 21), or null when the page skips it (empty, code fence, table rule, a bare "#").
 */
export function readLine(n, raw) {
  if (!raw.trim() || SKIP.test(raw)) return null;
  let text = raw.replace(DECOR, "").trim();
  if (text.startsWith("|")) text = text.slice(1);
  if (text.endsWith("|")) text = text.slice(0, -1);
  const h = HEADING.exec(text.trim());
  if (h) {
    const title = clean(h[1]);
    return title ? { n, raw, en: title, pl: "", stray: false, heading: true } : null;
  }
  text = text.replace(LEAD, "").trim();
  if (!text) return null;
  const [en0, pl0, hadSep] = splitLine(text);
  const v = { n, raw, en: clean(en0), pl: clean(pl0), stray: false };
  // a third column: the sentence's own words with their Polish (D42); anything else there (an old "| emoji") is dropped
  if (v.pl.includes("|")) {
    const [pl, ...rest] = v.pl.split("|");
    v.pl = clean(pl);
    const gloss = sentenceGloss(rest.join(","));
    if (gloss.length) v.gloss = gloss;
  }
  const letters = [...text].filter((c) => /\p{L}/u.test(c));
  const asciiShare = letters.length ? letters.filter((c) => c.codePointAt(0) < 128).length / letters.length : 0;
  if (clean(text).endsWith(":") || HEADER_WORDS.has(stripChars(v.en.toLowerCase(), " :"))
      || (!hadSep && (words(v.en).length > MAX_WORDS || asciiShare < 1))) {
    v.stray = true;
  }
  return v;
}

/** The third column of a sentence (D42), "like = lubić, carrots = marchewki" -> [["like", "lubić"], ...]. */
export function sentenceGloss(text) {
  return text.split(/[,;]/).map((p) => p.split("=").map((x) => clean(x).replace(/[.\s]+$/, ""))).filter((p) => p.length === 2 && p[0] && p[1]);
}

/** A pasted text -> its lines (items, headings and stray lines), in order. */
export function parseText(text) {
  return String(text ?? "").replace(/\r\n/g, "\n").split("\n")
    .map((raw, i) => readLine(i + 1, raw))
    .filter(Boolean);
}

// ---------------------------------------------------------------- names (D25), as in the checker

const NOT_NAMES = new Set(`I I'm I've I'll I'd OK
Monday Tuesday Wednesday Thursday Friday Saturday Sunday
January February March April May June July August September October November December
English Polish Poland England Britain British
Mum Dad Mummy Daddy Grandma Grandpa Granny`.split(/\s+/));
const NAME_TRIM = ".,!?;:\"'()“”„";

const nameCore = (w) => stripChars(w, NAME_TRIM).replace(/’/g, "'");
const looksLikeName = (core) => /^[A-Z][a-z']+$/.test(core) && !NOT_NAMES.has(core);

/** Capitalised words after the first word of a sentence (the checker's names()). */
export function names(en) {
  const ws = words(en);
  return ws.filter((w, i) => i > 0 && !/[.!?]$/.test(ws[i - 1]) && looksLikeName(nameCore(w))).map(nameCore);
}

/** Page only (03 left it to 05): a word card opening with a capitalised word, not from the course, no sentence end,
 * and the Polish empty or capitalised too ("Hogwarts", "Hogwarts | Hogwart"). "Sharpener | temperówka" passes. */
function nameFirst(en, pl) {
  const ws = words(en);
  return ws.length <= MAX_WORD_CARD && !/[.!?]$/.test(en) && looksLikeName(nameCore(ws[0] || ""))
    && (!pl || /^\p{Lu}/u.test(pl));
}

// ---------------------------------------------------------------- data (ticket 04's files + function-words.json)

/** The app's VoskLexicon.tokens (course.json "normalize"): lower case, not a letter/digit/apostrophe -> space. */
export const voskTokens = (s) => clean(s).toLowerCase().replace(/[^\p{L}\p{N}']+/gu, " ").split(" ").filter(Boolean);
export const itemKey = (s) => voskTokens(s).join(" ");

/** Blocklist folding and tokens (blocklist.json "normalize", assignment_link.fold/tokens). */
export const fold = (s) => s.toLowerCase().replace(/ł/g, "l").normalize("NFD").replace(/\p{M}/gu, "");
export const blockTokens = (s) => fold(s).match(/[a-z0-9]+/g) || [];

/** blocklist.json "match" (assignment_link.blocked). */
export function blocked(text, entries) {
  const t = blockTokens(clean(text));
  for (const entry of entries) {
    if (entry.endsWith("*")) {
      const stem = blockTokens(entry.slice(0, -1)).join(" ");
      if (stem && t.some((x) => x.startsWith(stem))) return true;
      continue;
    }
    const e = blockTokens(entry);
    if (!e.length) continue;
    for (let k = 0; k + e.length <= t.length; k++) {
      if (e.every((x, j) => t[k + j] === x)) return true;
    }
  }
  return false;
}

/**
 * The validator's data. course: course.json; blocklist: blocklist.json (or the vectors' {"blocklist": [...]});
 * functionWords: function-words.json; vosk: the unzipped known-word list as text, or null while it loads.
 */
export function makeData({ course, blocklist, functionWords, vosk = null }) {
  const byKey = new Map();
  const words1 = new Map(); // course words only, for a sentence's content words
  for (const it of course?.items || []) {
    // ticket 22: a line is "z kursu" only when its English is the item's own text (no synonyms, no accepted answers)
    const key = itemKey(it.en);
    if (key && !byKey.has(key)) byKey.set(key, it);
    if (it.k === "w" && key && !words1.has(key)) words1.set(key, it);
  }
  const entries = blocklist ? (blocklist.blocklist || [...(blocklist.en || []), ...(blocklist.pl || [])]) : [];
  return {
    byKey,
    words: words1,
    blocklist: entries,
    functionWords: new Set(functionWords || []),
    vosk: typeof vosk === "string" ? new Set(vosk.split(/\r?\n/).filter(Boolean)) : vosk,
  };
}

/** The course item of an English text: its tokens, or the same without a leading a/an/the/to. */
export function courseItem(en, data) {
  const t = voskTokens(en);
  const hit = data.byKey.get(t.join(" "));
  if (hit) return hit;
  if (t.length > 1 && t.length <= MAX_WORD_CARD && ["a", "an", "the", "to"].includes(t[0])) {
    return data.byKey.get(t.slice(1).join(" ")) || null;
  }
  return null;
}

/** The checker's content_words: every word not in the function-word list. */
export function contentWords(en, data) {
  return words(en).map((w) => w.toLowerCase().replace(/’/g, "'").replace(/[^a-z']/g, ""))
    .filter((t) => t && !data.functionWords.has(t));
}

/** D20: a word Vosk lacks, split into two known words ("schoolbag" -> "school bag"), the most even split; or null. */
export function splitSuggestion(word, vosk) {
  let best = null;
  for (let i = 2; i <= word.length - 2; i++) {
    const a = word.slice(0, i);
    const b = word.slice(i);
    if (/^[a-z]+$/.test(a) && /^[a-z]+$/.test(b) && vosk.has(a) && vosk.has(b)) {
      const score = Math.min(a.length, b.length);
      if (!best || score > best.score) best = { score, to: `${a} ${b}` };
    }
  }
  return best ? best.to : null;
}

// ---------------------------------------------------------------- validate

/**
 * Every line at once -> one status each, in order:
 *   {status: "course"|"own"|"fix"|"pending"|"none", reasons: [Polish], kind: "w"|"p"|"s"|null, course: item|null,
 *    shape: "card"|"tiles" of an Own item, else null,
 *    split: {word, to}|null, missing: [content words of a sentence not on the list, an offer], en, pl (cleaned, no emoji)}
 * A line is {en, pl, stray?, heading?, raw?}. "pending" = only the Vosk list is still loading ("sprawdzam"); "none" =
 * a heading, kept in place, no reasons.
 * Rules in the checker's order; the course wins over the Polish, shape and Vosk rules (the app teaches it as it is).
 */
export function validate(lines, data) {
  const seen = new Set();
  const items = lines.filter((l) => !l.stray && !l.heading && clean(l.en));
  const listKeys = new Set(items.map((l) => itemKey(l.en)));
  const onList = new Set(items.map((l) => unitKey(l.en, data)));
  return lines.map((line) => {
    const s = { status: "fix", reasons: [], kind: null, shape: null, course: null, split: null, missing: [], en: line.en, pl: line.pl };
    if (line.heading) { s.status = "none"; return s; }
    if (line.stray) { s.reasons.push(R.STRAY); return s; }
    const r = s.reasons;
    let en = clean(line.en);
    let pl = clean(line.pl);
    if (hasEmoji(line.raw ?? `${en} ${pl}`)) {
      r.push(R.EMOJI);
      en = clean(stripEmoji(en));
      pl = clean(stripEmoji(pl));
    }
    s.en = en;
    s.pl = pl;
    if (!en) { r.push(R.NO_EN); return s; }
    const key = itemKey(en) || en.toLowerCase();
    if (seen.has(key)) { r.push(R.DUP); return s; }
    seen.add(key);
    const nw = words(en).length;
    s.course = courseItem(en, data);
    if (s.course) {
      s.kind = s.course.k;
    } else {
      s.kind = nw <= MAX_WORD_CARD ? "w" : "s";
      s.shape = ownShape(en, data);
      if (!pl) r.push(R.NO_PL);
      const cw = contentWords(en, data).length;
      if (nw > MAX_WORDS) r.push(R.longWords(nw));
      else if (nw > MAX_WORD_CARD && cw > MAX_CONTENT_WORDS) r.push(R.content(cw));
      if (length(en) > MAX_EN && nw <= MAX_WORDS) r.push(R.longEn(length(en)));
    }
    if (length(pl) > MAX_PL) r.push(R.longPl(length(pl)));
    if (!s.course) {
      if (names(en).length) r.push(R.NAME);
      else if (nameFirst(en, pl)) r.push(R.NAME_FIRST);
    }
    if (data.blocklist.length && (blocked(en, data.blocklist) || blocked(pl, data.blocklist))) r.push(R.BLOCKED);
    if (!s.course && data.vosk) {
      for (const tok of voskTokens(en)) {
        if (data.vosk.has(tok)) continue;
        const to = splitSuggestion(tok, data.vosk);
        if (to) {
          r.push(R.voskSplit(tok));
          s.split ??= { word: tok, to };
        } else {
          r.push(R.vosk(tok));
        }
      }
    }
    if (s.kind === "s" && !r.length) s.missing = sentenceUnits(en, data, new Set([...listKeys, ...(line.gloss || []).map(([w]) => itemKey(w))])).filter((u) => !onList.has(unitKey(u, data)));
    if (r.length) s.status = "fix";
    else s.status = s.course || data.vosk ? (s.course ? "course" : "own") : "pending";
    return s;
  });
}

// ---------------------------------------------------------------- card or tiles (D38)

/**
 * What the child gets for an Own item: "card" = a word card, the name of one thing ("sharpener", "pencil case"): one
 * word, or 2-3 words with none on the function-word list and at least one that is not a course word (the -s form of one
 * counts as one: "apples"), or 2-3 function words only ("yes I do": nothing to require as a tile); "tiles" = the
 * sentence exercise, everything else ("catch a ball", "red apple"). The wire form (kind) does not depend on it.
 */
export function ownShape(en, data) {
  const t = voskTokens(en);
  if (words(clean(en)).length === 1) return "card";
  if (t.length > MAX_WORD_CARD) return "tiles";
  const functional = t.filter((w) => data.functionWords.has(w)).length;
  if (functional) return functional === t.length ? "card" : "tiles";
  return t.some((w) => !data.words.has(itemKey(courseWordOf(w, data)))) ? "card" : "tiles";
}

// ---------------------------------------------------------------- a sentence's content words

/** Identity of a unit on the list: the course item it is, else its own text. */
export function unitKey(en, data) {
  const c = courseItem(en, data);
  return c ? `c:${c.k}${c.id}` : `o:${itemKey(en)}`;
}

/** A word form back to its course word ("sandwiches" -> "sandwich", "likes" -> "like"); else the form itself. */
function courseWordOf(tok, data) {
  if (data.words.has(tok)) return data.words.get(tok).en;
  const tries = [];
  if (tok.endsWith("ies")) tries.push(tok.slice(0, -3) + "y");
  if (tok.endsWith("es")) tries.push(tok.slice(0, -2));
  if (tok.endsWith("s")) tries.push(tok.slice(0, -1));
  const t = tries.find((x) => data.words.has(x));
  return t ? data.words.get(t).en : tok;
}

/**
 * The content words of a sentence, as the page offers to add them: a run of 3 or 2 words that is a course item or
 * in listKeys (a line on the list, or a pair the answer's third column kept together: "get up") stays one unit; any other content word is one unit, as its course word.
 */
export function sentenceUnits(en, data, listKeys = new Set()) {
  const t = voskTokens(en);
  const out = [];
  for (let i = 0; i < t.length; i++) {
    if (data.functionWords.has(t[i])) continue;
    let unit = null;
    for (const n of [3, 2]) {
      const run = t.slice(i, i + n);
      if (run.length < n) continue;
      const key = run.join(" ");
      const course = data.byKey.get(key);
      // a run ending in a function word is one unit only as a course WORD ("thank you"), not a phrase ("give me")
      const ofCourse = course && (course.k === "w" || !data.functionWords.has(run[n - 1]));
      if (ofCourse || listKeys.has(key)) { unit = key; i += n - 1; break; }
    }
    unit ??= courseWordOf(t[i], data);
    if (!out.includes(unit)) out.push(unit);
  }
  return out;
}

/**
 * The author asked for a sentence's words: the ones not on the list become lines {origin: "words"} right before it, with
 * the Polish the answer gave for them (its own third column first, then another sentence's), else an empty one.
 */
export function addSentenceWords(entries, id, data, newId) {
  const at = entries.findIndex((e) => e.id === id);
  if (at < 0) return entries;
  const { missing } = validate(entries, data)[at];
  const polish = new Map([entries[at], ...entries].flatMap((e) => e.gloss || []).reverse().map(([en, pl]) => [itemKey(en), pl]));
  return [...entries.slice(0, at), ...missing.map((en) => ({ id: newId(), en, pl: polish.get(itemKey(en)) || "", origin: "words" })), ...entries.slice(at)];
}

/**
 * A draft saved before ticket 23: the words the page had put before a sentence by itself (origin "sentence") go, unless
 * the author wrote a Polish text or changed the word.
 */
export function dropAutoWords(entries, data) {
  const parents = new Map(entries.map((e) => [e.id, e]));
  return entries.filter((e) => {
    if (e.origin !== "sentence" || e.pl) return true;
    const parent = parents.get(e.parent);
    if (!parent) return false;
    const key = itemKey(e.en);
    return !sentenceUnits(parent.en, data, new Set([key])).includes(key);
  });
}

// ---------------------------------------------------------------- fix by request (D34; the checker's fix/merge)

/** The fix request for the same chat: only the bad lines and their reasons, or null when nothing is to fix. */
export function fixRequest(lines, statuses) {
  const bad = statuses.filter((s, i) => !lines[i].stray && !lines[i].heading && fixable(s));
  if (!bad.length) return null;
  const out = ["Popraw tylko te linie. Powód jest po strzałce. Odpowiedz jednym blokiem kodu z poprawionymi liniami "
    + "angielski | polski, po jednej na każdą linię poniżej, w tej samej kolejności, bez niczego przed nim i po nim.", ""];
  for (const s of bad) out.push(`${s.en} | ${s.pl || "?"} -> ${s.reasons.join("; ")}`);
  return out.join("\n");
}

export const fixable = (s) => s.reasons.length > 0 && !s.reasons.some((r) => NOT_FIXABLE.has(r));

/**
 * A pasted fix answer replaces the requested lines (ids), keeping their place: a fix line with the same English text
 * first, then the rest in order (03: a shortened sentence no longer matches its old text), but only when as many fix
 * lines as requested lines are left unmatched. Otherwise the chat dropped or added a line and the order no longer says
 * which line is which: the unmatched requested lines stay as they were and the unmatched fix lines are added at the end,
 * origin "fix-extra" ("dodane z poprawki"). Same rule as scripts/agent/import_prompt_check.py merge.
 */
export function mergeFix(entries, requestedIds, fixText, newId) {
  const fixes = parseText(fixText).filter((l) => !l.stray && !l.heading).map((l) => ({ en: l.en, pl: l.pl, gloss: l.gloss }));
  const requested = entries.filter((e) => requestedIds.includes(e.id));
  const used = new Set();
  const by = new Map();
  for (const e of requested) {
    const k = fixes.findIndex((f, i) => !used.has(i) && itemKey(f.en) === itemKey(e.en));
    if (k >= 0) { used.add(k); by.set(e.id, fixes[k]); }
  }
  const restReq = requested.filter((e) => !by.has(e.id));
  const restFix = fixes.map((_, i) => i).filter((i) => !used.has(i));
  if (restReq.length === restFix.length) restReq.forEach((e, j) => { used.add(restFix[j]); by.set(e.id, fixes[restFix[j]]); });
  const withGloss = (e, gloss) => gloss ? { ...e, gloss } : e;
  const out = entries.map((e) => by.has(e.id)
    ? withGloss({ id: e.id, en: by.get(e.id).en, pl: by.get(e.id).pl, origin: "fix" }, by.get(e.id).gloss || e.gloss) : e);
  fixes.forEach((f, i) => { if (!used.has(i)) out.push(withGloss({ id: newId(), en: f.en, pl: f.pl, origin: "fix-extra" }, f.gloss)); });
  return out;
}
