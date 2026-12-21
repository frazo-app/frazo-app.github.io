// The result messages parents send back (teacher-module 07; formats.md 5, D10, D15, D21). Pure: no DOM, no storage,
// no network. The reader follows scripts/agent/assignment_link.py (decode_result, read_message) line for line and is
// checked against vectors.json in results.test.mjs. Children's names stay in the values this module returns; they
// never go into a link, a file name or a URL.

const RESULT_VERSION = "2";
const HARDEST_LIMIT = 3;
const LETTER_STATE = { s: "unaided", h: "hinted", b: "miss", n: "none", x: "not_met", u: "waiting" };
const MET = new Set(["unaided", "hinted", "miss", "none"]);
const TEXT_ANSWER = { "samo": "unaided", "z podpowiedzią": "hinted", "ostatnio z błędem": "miss", "jeszcze bez odpowiedzi": "none" };
const STRENGTH = { miss: 0, none: 0, hinted: 1, unaided: 2 };

export const isMet = (it) => MET.has(it.state);

function parseDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || "");
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? s : null;
}

const isoOf = (ymd8) => (/^\d{8}$/.test(ymd8) ? parseDate(`${ymd8.slice(0, 4)}-${ymd8.slice(4, 6)}-${ymd8.slice(6)}`) : null);

/** The table row a result link's compact part carries (formats.md 5.2), or {refused: "BAD_RESULT"}. */
export function decodeResult(compact) {
  const bad = { refused: "BAD_RESULT" };
  const f = compact.split("~");
  if ((f.length !== 5 && f.length !== 6) || f[0] !== RESULT_VERSION) return bad;
  const [, aid, , , states] = f;
  const due = isoOf(f[2]);
  const today = isoOf(f[3]);
  if ((aid && !/^[0-9a-z]{8}$/.test(aid)) || !due || !today || !states) return bad;
  const items = [];
  for (const s of states.split(".")) {
    const m = /^(?:([shbn])(\d{8})([1-9]\d{0,5})?|([xu]))$/.exec(s);
    if (!m) return bad;
    if (m[4]) { items.push({ state: LETTER_STATE[m[4]] }); continue; }
    const d = isoOf(m[2]);
    if (!d) return bad;
    items.push({ state: LETTER_STATE[m[1]], date: d, misses: Number(m[3] || 0), late: d > due });
  }
  const hard = [];
  if (f.length === 6 && f[5]) {
    for (const k of f[5].split(".")) {
      const n = Number(k);
      if (!/^[1-9]\d*$/.test(k) || n > items.length || hard.includes(n) || !isMet(items[n - 1])) return bad;
      hard.push(n);
    }
    if (hard.length > HARDEST_LIMIT) return bad;
  }
  return { version: 2, assignmentId: aid || null, due, today, items, hardest: hard };
}

const QUOTE_PREFIX = /^[\s>"'„”»«]+/;
const QUOTE_SUFFIX = /[ "”']+$/;
const ITEM_LINE = /^(.+): (\d\d)\.(\d\d), (samo|z podpowiedzią|ostatnio z błędem|jeszcze bez odpowiedzi), (\d+) (?:błąd|błędy|błędów)(, po terminie)?$/;
const NOT_MET = ": jeszcze nie było";
const HARD_LABEL = "Do sprawdzenia na lekcji: ";

const lines = (text) => text.replace(/\r/g, "").split("\n").map((ln) => ln.replace(QUOTE_PREFIX, "").replace(QUOTE_SUFFIX, ""));

function header(text, label) {
  for (const ln of lines(text)) {
    if (ln.startsWith(`${label}: `)) return ln.slice(label.length + 2).trim() || null;
  }
  return null;
}

/** "Poznane słowa: <met> z <all>" of the text, or null. */
function counted(text) {
  const m = /^(\d+) z (\d+)$/.exec(header(text, "Poznane słowa") || "");
  return m ? { met: Number(m[1]), all: Number(m[2]) } : null;
}

/**
 * What the page reads from one pasted message (formats.md 5.3): the result link first, the human text as the fallback,
 * else {refused: "NOT_A_RESULT"}. One check beyond the reference script: a link cut by a line break right after a whole
 * state still decodes, with fewer items; when the text's "Poznane słowa: m z n" disagrees with it, it is not used.
 */
export function readMessage(text) {
  const count = counted(text);
  for (const m of text.matchAll(/#r=([0-9a-z~.]+)/g)) {
    const got = decodeResult(m[1]);
    if (got.refused) continue;
    if (count && (count.all !== got.items.length || count.met !== got.items.filter(isMet).length)) continue;
    return { ...got, source: "link", childName: header(text, "Imię") };
  }
  return readText(text);
}

function readText(text) {
  const full = (s) => {
    const m = /^(\d\d)\.(\d\d)\.(\d{4})$/.exec(s || "");
    return m ? parseDate(`${m[3]}-${m[2]}-${m[1]}`) : null;
  };
  const due = full(header(text, "Termin"));
  const today = full(header(text, "Stan na"));
  if (!due || !today) return { refused: "NOT_A_RESULT" };
  const items = [];
  let hardLine = null;
  for (const ln of lines(text)) {
    if (ln.startsWith(HARD_LABEL)) { hardLine = ln.slice(HARD_LABEL.length); continue; }
    const m = ITEM_LINE.exec(ln);
    if (m) {
      const year = Number(today.slice(0, 4)) - (Number(m[3]) > Number(today.slice(5, 7)) ? 1 : 0);
      const d = parseDate(`${year}-${m[3]}-${m[2]}`);
      if (!d) return { refused: "NOT_A_RESULT" };
      items.push({ name: m[1], state: TEXT_ANSWER[m[4]], date: d, misses: Number(m[5]), late: Boolean(m[6]) });
      continue;
    }
    if (ln.endsWith(NOT_MET) && !ln.startsWith("Zadanie:") && !ln.startsWith("Imię:")) {
      items.push({ name: ln.slice(0, -NOT_MET.length), state: "not_met" });
    }
  }
  if (!items.length) return { refused: "NOT_A_RESULT" };
  const names = items.map((it) => it.name);
  const hard = [];
  if (hardLine) {
    let pos = 0;
    while (pos < hardLine.length) {
      let best = null;
      for (const n of names) {
        const next = hardLine.slice(pos + n.length, pos + n.length + 2);
        if (hardLine.startsWith(n, pos) && (next === ", " || next === "") && (best === null || n.length > best.length)) best = n;
      }
      if (best === null) break;
      hard.push(names.indexOf(best) + 1);
      pos += best.length + 2;
    }
  }
  return { version: 2, assignmentId: null, due, today, items, hardest: hard, source: "text", childName: header(text, "Imię") };
}

/** The item names the text lines give, in order (a link of an unknown Assignment takes its names from them). */
function textNames(text) {
  const out = [];
  for (const ln of lines(text)) {
    if (ln.startsWith(HARD_LABEL)) continue;
    const m = ITEM_LINE.exec(ln);
    if (m) out.push(m[1]);
    else if (ln.endsWith(NOT_MET) && !ln.startsWith("Zadanie:") && !ln.startsWith("Imię:")) out.push(ln.slice(0, -NOT_MET.length));
  }
  return out;
}

/**
 * One pasted message as the page keeps it: {read, names, signature, key} (read = readMessage; names = the item names
 * of the text lines; signature = the "Zadanie:" line; key = who sent it: the name line, else the message itself, so the
 * same message pasted twice is one). Kept in this browser only.
 */
export function readPasted(text) {
  const read = readMessage(text);
  const who = read.childName ? read.childName.toLowerCase() : null;
  const link = /#r=([0-9a-z~.]+)/.exec(text);
  return {
    read,
    names: textNames(text),
    signature: header(text, "Zadanie"),
    key: who ? `imię:${who}` : `bez:${read.source === "link" && link ? link[1] : text.replace(/\s+/g, " ").trim()}`,
  };
}

/** Where one message ends and the next begins in a paste of several: a "Frazo: wynik Zadania" line, or a second link. */
export function splitMessages(text) {
  const out = [];
  let cur = [];
  let hasLink = false;
  const push = () => { if (cur.some((l) => l.trim())) out.push(cur.join("\n")); cur = []; hasLink = false; };
  for (const ln of text.replace(/\r/g, "").split("\n")) {
    if (ln.includes("Frazo: wynik Zadania") || (ln.includes("#r=") && hasLink)) push();
    cur.push(ln);
    if (ln.includes("#r=")) hasLink = true;
  }
  push();
  return out;
}

/**
 * The item names of an Assignment for its table: the known list of this browser, else the message's own text lines
 * (a Waiting item has no line), else "pozycja N".
 */
function itemNames(known, pasted) {
  const n = pasted.reduce((max, p) => Math.max(max, p.read.items.length), known ? known.items.length : 0);
  if (known && known.items.length === n) return known.items.slice();
  const out = Array.from({ length: n }, (_, k) => `pozycja ${k + 1}`);
  for (const p of pasted) {
    if (p.read.items.length !== n) continue;
    const slots = p.read.items.map((it, k) => (it.state === "waiting" ? -1 : k)).filter((k) => k >= 0);
    if (p.names.length !== slots.length) continue;
    slots.forEach((k, j) => { out[k] = p.names[j]; });
    p.read.items.forEach((it, k) => { if (it.state === "waiting") out[k] = "słowo czeka na aktualizację aplikacji"; });
    return out;
  }
  return out;
}

const plCollator = new Intl.Collator("pl");

/**
 * The table of one Assignment from the messages pasted for it: one row per child (the newer message of the same child
 * wins: later "Stan na", else the later paste), and the group's hardest items ("do sprawdzenia na lekcji": in most
 * children's hardest, then most misses of all children, then link order). known = {items: [names]} or null.
 */
export function resultTable(known, pasted) {
  const ok = pasted.filter((p) => !p.read.refused);
  const latest = new Map();
  for (const p of ok) {
    const prev = latest.get(p.key);
    if (!prev || p.read.today >= prev.read.today) latest.set(p.key, p);
  }
  const kept = [...latest.values()];
  const items = itemNames(known, kept);
  const rows = kept.map((p) => ({
    who: p.read.childName,
    met: p.read.items.filter(isMet).length,
    all: p.read.items.length,
    hardest: p.read.hardest.map((k) => items[k - 1]),
    today: p.read.today,
    late: p.read.items.some((it) => it.late),
    source: p.read.source,
  }));
  rows.sort((a, b) => (a.who === null) - (b.who === null) || plCollator.compare(a.who || "", b.who || ""));
  const tally = items.map((name, k) => ({ name, position: k + 1, children: 0, misses: 0 }));
  for (const p of kept) {
    for (const k of p.read.hardest) if (tally[k - 1]) tally[k - 1].children++;
    p.read.items.forEach((it, k) => { if (tally[k] && it.misses) tally[k].misses += it.misses; });
  }
  const hardest = tally.filter((t) => t.children > 0)
    .sort((a, b) => b.children - a.children || b.misses - a.misses || a.position - b.position)
    .slice(0, HARDEST_LIMIT);
  return { items, rows, hardest };
}
