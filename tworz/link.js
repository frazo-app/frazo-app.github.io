// The Assignment link v2 (teacher-module 06): the encoder of .scratch/teacher-module/formats.md (normative) and the
// app's decoding rules, so the page never hands out a link the app refuses (formats.md section 6). Read line for line
// from the reference scripts/agent/assignment_link.py; link.test.mjs runs every link/encode vector of vectors.json.
// No dependency but validate.js (the same cleaning and blocklist rule, section 1 and 4). Pure: no DOM, no network.
import { clean, blocked } from "./validate.js";
import { plural } from "./dom.js";

export const LINK_BASE = "https://frazo-app.github.io/z/";
export const MAX_ITEMS = 40;
export const MAX_EN = 30;
export const MAX_PL = 40;
export const MAX_SIGNATURE = 60;
const V1_MAX_IDS = 100;
const MAX_COURSE_ID = 2n ** 53n - 1n;
const MAX_V1_ID = 2n ** 63n - 1n;
/** Above this many characters the page says "za dużo na kod QR" (ticket 02 measured: 1,157 characters need QR v24). */
export const QR_MAX_LINK = 1000;

const COURSE_KINDS = { w: "word", p: "phrase", s: "sentence" };
const OWN_KINDS = { w: "word", s: "sentence" };
const KIND_LETTER = { word: "w", phrase: "p", sentence: "s" };
const OWN_WORDS = { word: [1, 3], sentence: [4, 6] };

const length = (s) => [...s].length;

class Refused extends Error {
  constructor(reason) { super(reason); this.reason = reason; }
}

// ---------------------------------------------------------------- v2 text (section 1)

const SAFE = /[A-Za-z0-9-]/;
const utf8 = new TextEncoder();

export function encText(s) {
  let out = "";
  for (const b of utf8.encode(s)) {
    const c = String.fromCharCode(b);
    if (b < 0x80 && SAFE.test(c)) out += c;
    else if (b === 0x20) out += "_";
    else out += "%" + b.toString(16).toUpperCase().padStart(2, "0");
  }
  return out;
}

/** Bytes of a %-escaped field ("_" or "+" as the space byte given), or null on a bad escape. */
function unescape(raw, space) {
  const bytes = [];
  for (let i = 0; i < raw.length;) {
    const c = raw[i];
    if (c === "%") {
      const h = raw.slice(i + 1, i + 3);
      if (!/^[0-9A-Fa-f]{2}$/.test(h)) return null;
      bytes.push(parseInt(h, 16));
      i += 3;
    } else if (c === space) {
      bytes.push(0x20);
      i += 1;
    } else {
      const cp = raw.codePointAt(i);
      const ch = String.fromCodePoint(cp);
      bytes.push(...utf8.encode(ch));
      i += ch.length;
    }
  }
  return new Uint8Array(bytes);
}

/** The v2 decoding of one field: the CLEANED text, or null when the raw field is not well formed. */
export function decText(raw) {
  if (!/^[A-Za-z0-9\-_%]*$/.test(raw)) return null;
  const bytes = unescape(raw, "_");
  if (!bytes) return null;
  try {
    return clean(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));
  } catch {
    return null;
  }
}

/** v1 value decoding (java.net.URLDecoder): "+" is a space, %XX bytes, bad UTF-8 -> U+FFFD; null on a bad %. */
function formDecode(raw) {
  const bytes = unescape(raw, "+");
  return bytes && new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
}

// ---------------------------------------------------------------- decoding (sections 2, 3.4)

function queryPairs(url) {
  url = url.split("#", 1)[0];
  const q = url.includes("?") ? url.slice(url.indexOf("?") + 1) : url;
  const params = new Map();
  for (const pair of q.split("&")) {
    if (!pair) continue;
    const eq = pair.indexOf("=");
    const name = eq < 0 ? pair : pair.slice(0, eq);
    if (!params.has(name)) params.set(name, eq < 0 ? "" : pair.slice(eq + 1));
  }
  return params;
}

function parseDate(s) {
  if (s == null) return null;
  const m = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(s);
  if (!m) return null;
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  if (y < 1 || mo < 1 || mo > 12 || d < 1) return null;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];
  return d <= days ? s : null;
}

const toBig36 = (s) => [...s].reduce((n, c) => n * 36n + BigInt(parseInt(c, 36)), 0n);

/** The link's Assignment ({version, assignmentId, due, signature, items}) or {refused: MalformedReason}. */
export function decode(url, blocklist = []) {
  try {
    return decodeOrThrow(url, blocklist);
  } catch (e) {
    if (e instanceof Refused) return { refused: e.reason };
    throw e;
  }
}

function decodeOrThrow(url, blocklist) {
  const raw = queryPairs(url);
  if (!raw.has("v")) throw new Refused("MISSING_VERSION");
  const v = formDecode(raw.get("v"));
  if (v == null) throw new Refused("MISSING_VERSION");
  if (!/^[0-9]+$/.test(v)) throw new Refused("UNKNOWN_VERSION");
  const n = BigInt(v);
  if (n === 1n) return decodeV1(raw);
  if (n === 2n) return decodeV2(raw, blocklist);
  throw new Refused("UNKNOWN_VERSION");
}

function decodeV1(raw) {
  const w = raw.has("w") ? formDecode(raw.get("w")) : "";
  const ids = [];
  if (w != null && w.trim()) {
    for (const part of w.split(",")) {
      const p = part.trim();
      if (!/^\+?[0-9]+$/.test(p)) throw new Refused("BAD_ID");
      const id = BigInt(p.replace("+", ""));
      if (id <= 0n || id > MAX_V1_ID) throw new Refused("BAD_ID");
      if (!ids.includes(id)) ids.push(id);
    }
  }
  if (!ids.length) throw new Refused("NO_IDS");
  if (ids.length > V1_MAX_IDS) throw new Refused("TOO_MANY_IDS");
  const due = raw.has("d") ? parseDate(formDecode(raw.get("d"))) : null;
  if (due == null) throw new Refused("BAD_DATE");
  const t = raw.has("t") ? formDecode(raw.get("t")) : null;
  const signature = t != null ? clean(t) : "";
  if (!signature) throw new Refused("MISSING_TEACHER");
  if (length(signature) > MAX_SIGNATURE) throw new Refused("TEACHER_TOO_LONG");
  return { version: 1, assignmentId: null, due, signature, items: ids.map((id) => ({ source: "course", kind: "word", id: Number(id) })) };
}

function decodeV2(raw, blocklist) {
  if (!raw.has("a")) throw new Refused("MISSING_ASSIGNMENT_ID");
  if (!/^[0-9a-z]{8}$/.test(raw.get("a"))) throw new Refused("BAD_ASSIGNMENT_ID");
  const due = parseDate(raw.get("d"));
  if (due == null) throw new Refused("BAD_DATE");
  const signature = raw.has("t") ? decText(raw.get("t")) : null;
  if (!signature) throw new Refused("MISSING_TEACHER");
  if (length(signature) > MAX_SIGNATURE) throw new Refused("TEACHER_TOO_LONG");
  if (!raw.get("i")) throw new Refused("NO_ITEMS");
  const items = [];
  const seen = new Set();
  for (const part of raw.get("i").split("~")) {
    const item = decodeItem(part);
    const key = item.source === "course" ? `c ${item.kind} ${item.id}` : `o ${item.kind} ${item.en.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(item);
  }
  if (items.length > MAX_ITEMS) throw new Refused("TOO_MANY_ITEMS");
  if (blocked(signature, blocklist)) throw new Refused("BLOCKLISTED");
  for (const it of items) {
    if (it.source === "own" && (blocked(it.en, blocklist) || blocked(it.pl, blocklist))) throw new Refused("BLOCKLISTED");
  }
  return { version: 2, assignmentId: raw.get("a"), due, signature, items };
}

function decodeItem(part) {
  const fields = part.split(".");
  if (fields.length === 1) {
    const m = /^([wps])([1-9a-z][0-9a-z]*)$/.exec(part);
    if (!m) throw new Refused("BAD_ITEM");
    const id = toBig36(m[2]);
    if (id > MAX_COURSE_ID) throw new Refused("BAD_ITEM");
    return { source: "course", kind: COURSE_KINDS[m[1]], id: Number(id) };
  }
  if (fields.length !== 3 || !Object.hasOwn(OWN_KINDS, fields[0])) throw new Refused("BAD_ITEM");
  const en = decText(fields[1]);
  const pl = decText(fields[2]);
  if (!en || !pl) throw new Refused("BAD_ITEM");
  if (length(en) > MAX_EN || length(pl) > MAX_PL) throw new Refused("ITEM_TOO_LONG");
  const kind = OWN_KINDS[fields[0]];
  const [lo, hi] = OWN_WORDS[kind];
  const nw = en.split(" ").length;
  if (nw < lo || nw > hi) throw new Refused("BAD_SHAPE");
  return { source: "own", kind, en, pl };
}

// ---------------------------------------------------------------- encoding (section 6)

/**
 * The canonical v2 link of an Assignment {assignmentId, due, signature, items}, or {refused: reason}. The refusals are
 * the decoder's own: the encoder builds the string and decodes it with the app's rules.
 */
export function encode(a, blocklist = []) {
  const parts = [];
  const seen = new Set();
  for (const it of a.items) {
    let part;
    let key;
    if (it.source === "course") {
      if (!Number.isInteger(it.id) || it.id <= 0 || !Object.hasOwn(KIND_LETTER, it.kind)) return { refused: "BAD_ITEM" };
      part = KIND_LETTER[it.kind] + it.id.toString(36);
      key = part;
    } else {
      const letter = it.kind === "word" ? "w" : it.kind === "sentence" ? "s" : "?";
      part = `${letter}.${encText(clean(it.en))}.${encText(clean(it.pl))}`;
      key = `${letter} ${clean(it.en).toLowerCase()}`;
    }
    if (seen.has(key)) continue;
    seen.add(key);
    parts.push(part);
  }
  const link = `${LINK_BASE}?v=2&a=${a.assignmentId}&d=${a.due}&t=${encText(clean(a.signature))}&i=${parts.join("~")}`;
  const got = decode(link, blocklist);
  return "refused" in got ? got : { link };
}

// ---------------------------------------------------------------- what the page needs around the encoder

const DRAFT_KIND = { w: "word", p: "phrase", s: "sentence" };

/** The checked lines of 05 (window.frazoDraft.items()) as Assignment items, in list order. */
export function toAssignmentItems(draft) {
  return draft.map((x) => (x.status === "course"
    ? { source: "course", kind: DRAFT_KIND[x.course.k], id: x.course.id }
    : { source: "own", kind: x.kind === "s" ? "sentence" : "word", en: x.en, pl: x.pl }));
}

/** What makes two lists the same Assignment: the items in order (own items by kind and lower-cased English, D27). */
export function itemsKey(items) {
  return JSON.stringify(items.map((it) => (it.source === "course" ? [it.kind, it.id] : [it.kind, clean(it.en).toLowerCase()])));
}

/**
 * The Assignment id of a link (formats.md 3.1, ticket 06 "Zmień"): the sent one when the items are the same (only the
 * date or the signature changed), else a new one. sent = {assignmentId, itemsKey} of the last link made, or null.
 */
export function chooseId(sent, items, make = newAssignmentId) {
  return sent && sent.assignmentId && sent.itemsKey === itemsKey(items) ? sent.assignmentId : make();
}

/** 8 random characters of 0-9a-z (crypto.getRandomValues, no modulo bias). */
export function newAssignmentId() {
  const abc = "0123456789abcdefghijklmnopqrstuvwxyz";
  let out = "";
  while (out.length < 8) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) {
      if (b < 252 && out.length < 8) out += abc[b % 36];
    }
  }
  return out;
}

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Today in local time as YYYY-MM-DD. */
export const today = (now = new Date()) => iso(now);

/** The due date's default: a week ahead, local time. */
export function defaultDue(now = new Date()) {
  return iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7));
}

/** dd.MM.yyyy of a YYYY-MM-DD (the card and the preview). */
export const plDate = (isoDate) => isoDate.split("-").reverse().join(".");

// ---------------------------------------------------------------- ticket 21: a long list, several Assignments

const NUMBERED = /^(\D*?)(\d+)(?!\d)/;

/** The name of an Assignment from its units' headings: "Unit 1-3", "My school – Pets", one heading as it is. */
function unitsName(names) {
  if (!names.length) return null;
  if (names.length === 1) return names[0];
  const first = NUMBERED.exec(names[0]);
  const last = NUMBERED.exec(names[names.length - 1]);
  if (first && last && first[1] === last[1]) return `${first[1]}${first[2]}-${last[2]}`;
  return `${names[0]} – ${names[names.length - 1]}`;
}

/**
 * The checked list, in page order, as Assignments of at most `max` items (formats.md 3.3: 40), named by their units.
 * seq: the list's headings ({heading: true, en}) and items (anything else), in order. A unit is a heading and the items
 * up to the next one; items before the first heading are a unit with no name. Units are packed whole, greedily in
 * order; a unit over `max` is cut into parts of `max` ("Unit 4, część 1"). With no headings at all: parts of `max` in
 * order, "Część 1", "Część 2" (no name when one part is enough). Returns [{name: string|null, items}].
 */
export function packAssignments(seq, max = MAX_ITEMS) {
  const units = [];
  let unit = null;
  for (const x of seq) {
    if (x.heading) { unit = { name: x.en, items: [] }; units.push(unit); continue; }
    if (!unit) { unit = { name: null, items: [] }; units.push(unit); }
    unit.items.push(x);
  }
  const full = units.filter((u) => u.items.length);
  if (!full.some((u) => u.name)) {
    const items = full.flatMap((u) => u.items);
    const n = Math.ceil(items.length / max);
    return Array.from({ length: n }, (_, k) => ({ name: n > 1 ? `Część ${k + 1}` : null, items: items.slice(k * max, (k + 1) * max) }));
  }
  const parts = [];
  let cur = null;
  const close = () => {
    if (cur) parts.push({ name: unitsName(cur.names), items: cur.items });
    cur = null;
  };
  for (const u of full) {
    if (u.items.length > max) {
      close();
      const n = Math.ceil(u.items.length / max);
      for (let k = 0; k < n; k++) {
        parts.push({ name: u.name ? `${u.name}, część ${k + 1}` : `Część ${k + 1}`, items: u.items.slice(k * max, (k + 1) * max) });
      }
      continue;
    }
    if (cur && cur.items.length + u.items.length > max) close();
    cur ??= { names: [], items: [] };
    if (u.name) cur.names.push(u.name);
    cur.items.push(...u.items);
  }
  close();
  return parts;
}

/** The parent app holds at most this many active Assignments (ADR-0075). */
export const APP_ACTIVE = 3;

/** The one-line note over several Assignments, or null for one. */
export function partsNote(items, parts) {
  if (parts <= 1) return null;
  const head = `Słówek jest ${items}, więc ${plural(parts, "jest", "są", "jest")} ${parts} ${plural(parts, "Zadanie", "Zadania", "Zadań")}`;
  if (parts === 2) return `${head}: dziecko może mieć oba naraz.`;
  if (parts === APP_ACTIVE) return `${head}: dziecko może mieć wszystkie trzy naraz.`;
  return `${head}. Dziecko może mieć naraz najwyżej ${APP_ACTIVE}: kolejne wyślij, gdy skończy któreś z nich.`;
}
