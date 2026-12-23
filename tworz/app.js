// The Assignment page's glue (teacher-module 05): the three ways in, the checked list, fix in place or by request,
// the draft kept in this browser. Every rule is in validate.js; this file only reads, renders and stores.
// Only this site's own static files are fetched (data/, import-prompt.txt); nothing is sent anywhere.
import {
  makeData, validate, parseText, addSentenceWords, dropAutoWords, fixRequest, fixable, mergeFix, clean, contentWords, R,
} from "./validate.js";
import { $, plural } from "./dom.js";

const STORE_KEY = "frazo.tworz.draft.v1";

let data = null; // makeData(...) once course, blocklist and function words are in
let voskText = null; // the Vosk list, loaded after the first paste (about 0.5 MB gzipped)
let voskLoading = null;
let entries = []; // {id, en, pl, stray?, heading?, raw?, origin?} (before ticket 23 also parent, dismissed)
let requested = []; // ids in the last copied fix request
let nextId = 1;
let statuses = [];

const newId = () => nextId++;

// ---------------------------------------------------------------- storage (works with it empty or blocked)

function save() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({ v: 1, entries, requested }));
  } catch { /* private window or blocked storage: the page still works, the draft just does not survive */ }
}

function restore() {
  try {
    const doc = JSON.parse(localStorage.getItem(STORE_KEY) || "null");
    if (doc && doc.v === 1 && Array.isArray(doc.entries)) {
      entries = doc.entries.filter((e) => e && typeof e.en === "string" && Number.isInteger(e.id));
      requested = Array.isArray(doc.requested) ? doc.requested : [];
      nextId = entries.reduce((m, e) => Math.max(m, e.id), 0) + 1;
    }
  } catch { entries = []; }
}

// ---------------------------------------------------------------- data

async function fetchJson(path) {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r.json();
}

/** The gzipped Vosk list as text; a server that already unzipped it (Content-Encoding) is fine too. */
async function fetchVosk() {
  const r = await fetch("data/vosk-known.txt.gz");
  if (!r.ok) throw new Error(`vosk: ${r.status}`);
  const bytes = new Uint8Array(await r.arrayBuffer());
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    return new Response(stream).text();
  }
  return new TextDecoder().decode(bytes);
}

let base = null;
let baseLoad = null; // the one fetch of course, blocklist and function words; the link section reuses it
const loadBase = () => (baseLoad ??= Promise.all([
  fetchJson("data/course.json"), fetchJson("data/blocklist.json"), fetchJson("function-words.json")])
  .then(([course, blocklist, functionWords]) => ({ course, blocklist, functionWords })));
function rebuildData() {
  data = makeData({ ...base, vosk: voskText });
}

function loadVosk() {
  if (voskText || voskLoading) return voskLoading;
  voskLoading = fetchVosk().then((text) => {
    voskText = text;
    rebuildData();
    refresh();
  }).catch(() => {
    showError("Nie udało się wczytać listy słów, które aplikacja rozpoznaje. Odśwież stronę.");
  });
  return voskLoading;
}

function showError(msg) {
  const el = $("load-error");
  el.textContent = msg;
  el.hidden = false;
}

// ---------------------------------------------------------------- the list

/** Re-run the validator over the whole list, render, store. */
function refresh() {
  if (data) {
    statuses = validate(entries, data);
  }
  render();
  save();
}

function addText(text, way) {
  const lines = parseText(text);
  if (!lines.length) return 0;
  for (const l of lines) {
    entries.push(l.stray ? { id: newId(), en: clean(l.raw), pl: "", stray: true, raw: l.raw }
      : l.heading ? { id: newId(), en: l.en, pl: "", heading: true }
        : { id: newId(), en: l.en, pl: l.pl, raw: l.raw, origin: way, ...(l.gloss && { gloss: l.gloss }) });
  }
  loadVosk();
  refresh();
  const fix = statuses.filter((s) => s.status === "fix").length;
  const n = lines.filter((l) => !l.heading).length;
  $("check-status").textContent = `Sprawdzono ${n} ${plural(n, "linię", "linie", "linii")}`
    + (fix ? ": poniżej widać, co trzeba poprawić." : ".");
  return lines.length;
}

function updateEntry(id, field, value) {
  const e = entries.find((x) => x.id === id);
  if (!e) return;
  e[field] = clean(value);
  delete e.raw; // an edited line is judged on what it now says (emoji included)
  if (e.stray) { e.stray = false; const p = splitOne(e.en); e.en = p.en; e.pl = e.pl || p.pl; }
  refresh();
}

/** A stray line the author edited: read it again as one line ("pencil - ołówek" typed into the first box). */
function splitOne(text) {
  const l = parseText(text)[0];
  return l && !l.stray ? { en: l.en, pl: l.pl } : { en: clean(text), pl: "" };
}

function removeEntry(id) {
  entries = entries.filter((x) => x.id !== id);
  refresh();
}

function addWords(id) {
  const before = entries.length;
  entries = addSentenceWords(entries, id, data, newId);
  const n = entries.length - before;
  refresh();
  const at = entries.findIndex((e) => e.id === id);
  const noPl = statuses.slice(at - n, at).filter((s) => s.reasons.includes(R.NO_PL)).length;
  $("check-status").textContent = `Dodano ze zdania ${n} ${plural(n, "słowo", "słowa", "słów")}.`
    + (noPl ? ` Bez polskiego: ${noPl}. Wpisz tłumaczenie albo użyj „Skopiuj prośbę o poprawkę”.` : "");
}

function applySplit(id, split) {
  const e = entries.find((x) => x.id === id);
  if (!e) return;
  const re = new RegExp(`(^|[^\\p{L}\\p{N}'])${split.word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[^\\p{L}\\p{N}'])`, "iu");
  e.en = e.en.replace(re, (_, pre) => pre + split.to);
  delete e.raw;
  refresh();
}

// ---------------------------------------------------------------- render

const CHIP = {
  course: ["z kursu", "chip-course"],
  own: ["własne", "chip-own"],
  fix: ["do poprawy", "chip-fix"],
  pending: ["sprawdzam", "chip-pending"],
};

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k === "text") n.textContent = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids) if (c != null) n.append(c);
  return n;
}

function render() {
  const keep = document.activeElement?.dataset?.key; // keep focus across a re-render (keyboard use)
  const list = $("rows");
  list.replaceChildren();
  const counts = { course: 0, own: 0, fix: 0, pending: 0 };
  let items = 0;
  entries.forEach((e, i) => {
    if (e.heading) { list.append(renderHeading(e)); return; }
    const s = statuses[i] || { status: "pending", reasons: [], missing: [] };
    counts[s.status]++;
    if (!e.stray && !s.reasons.includes(R.DUP)) items++;
    list.append(renderRow(e, s, i + 1));
  });
  $("count-n").textContent = String(items);
  $("count-word").textContent = plural(items, "pozycja", "pozycje", "pozycji");
  $("n-course").textContent = String(counts.course);
  $("n-own").textContent = String(counts.own);
  $("n-fix").textContent = String(counts.fix);
  $("empty").hidden = entries.length > 0;
  renderFixBox();
  if (keep) document.querySelector(`[data-key="${CSS.escape(keep)}"]`)?.focus();
}

/** A heading of the answer ("Unit 1"): not an item, only a title in the list. */
function renderHeading(e) {
  return el("li", { class: "row is-heading" }, el("h3", { class: "unit", text: e.en }),
    el("div", { class: "actions" }, el("button", {
      type: "button", class: "act", "data-key": `${e.id}:del`, text: "Usuń nagłówek", "aria-label": `Usuń nagłówek ${e.en}`,
      onclick: () => removeEntry(e.id),
    })));
}

function renderRow(e, s, n) {
  const [chipText, chipClass] = CHIP[s.status];
  const isFix = s.status === "fix";
  const enInput = el("input", {
    type: "text", value: e.en, lang: "en", spellcheck: "false", autocomplete: "off",
    "aria-label": `Pozycja ${n}, po angielsku`, "data-key": `${e.id}:en`,
    onchange: (ev) => later(() => updateEntry(e.id, "en", ev.target.value)),
  });
  const plInput = s.status === "course"
    ? el("input", { type: "text", value: "", placeholder: "polski z kursu", disabled: true, "aria-label": `Pozycja ${n}, polski z kursu` })
    : el("input", {
      type: "text", value: e.pl || "", placeholder: e.stray ? "" : "dodaj polski", autocomplete: "off",
      "aria-label": `Pozycja ${n}, po polsku`, "data-key": `${e.id}:pl`,
      onchange: (ev) => later(() => updateEntry(e.id, "pl", ev.target.value)),
    });
  const actions = el("div", { class: "actions" });
  if (s.split) {
    actions.append(el("button", {
      type: "button", class: "act act-split", "data-key": `${e.id}:split`, text: `Podziel: ${s.split.to}`,
      "aria-label": `Podziel ${s.split.word} na ${s.split.to}`, onclick: () => applySplit(e.id, s.split),
    }));
  }
  if (s.missing?.length) {
    actions.append(el("button", {
      type: "button", class: "act act-words", "data-key": `${e.id}:words`, text: "Dodaj słowa",
      "aria-label": `Dodaj do listy słowa ze zdania: ${s.missing.join(", ")}`, onclick: () => addWords(e.id),
    }));
  }
  actions.append(el("button", {
    type: "button", class: "act", "data-key": `${e.id}:del`, text: "Usuń", "aria-label": `Usuń pozycję ${n}: ${e.en}`,
    onclick: () => removeEntry(e.id),
  }));
  const notes = [];
  if (s.reasons.length) notes.push(el("span", { class: "why", text: s.reasons.join("; ") }));
  if (e.origin === "words" || e.origin === "sentence") notes.push(el("span", { class: "from", text: "dodane ze zdania" }));
  if (e.origin === "fix-extra") notes.push(el("span", { class: "from", text: "dodane z poprawki" }));
  if (s.status !== "fix" && s.shape === "tiles") notes.push(el("span", { class: "from", text: "z kafelkami" }));
  if (s.missing?.length) notes.push(el("span", { class: "from", text: `słowa spoza listy: ${s.missing.join(", ")}` }));
  const note = notes.length ? el("p", { class: "note" }) : null;
  notes.forEach((x, k) => { if (k) note.append(" · "); note.append(x); });
  return el("li", {
    class: `row${isFix ? " is-fix" : ""}`,
  }, el("span", { class: `chip ${chipClass}`, text: chipText }), enInput, plInput, actions, note);
}

/** Run after the browser has moved focus (Tab after an edit), so the re-render keeps it where the author went. */
function later(fn) { setTimeout(fn, 0); }

function renderFixBox() {
  const bad = entries.filter((e, i) => !e.stray && statuses[i] && fixable(statuses[i]));
  $("fix-box").hidden = bad.length === 0 && requested.length === 0;
  $("fix-help").textContent = bad.length
    ? `Tylko ${bad.length} ${plural(bad.length, "zła linia", "złe linie", "złych linii")} i powody, do tego samego czatu z AI. Wklejona poprawka zastąpi te linie.`
    : "";
  $("copy-fix").hidden = bad.length === 0;
  $("fix-form").hidden = requested.length === 0;
}

// ---------------------------------------------------------------- clipboard

async function copyText(text, statusId, fallbackId, textId, done) {
  try {
    await navigator.clipboard.writeText(text);
    $(statusId).textContent = done;
    $(fallbackId).hidden = true;
  } catch {
    $(textId).value = text;
    $(fallbackId).hidden = false;
    $(textId).focus();
    $(textId).select();
    $(statusId).textContent = "Nie mogę skopiować sam: tekst jest zaznaczony poniżej, skopiuj go (Ctrl+C).";
  }
}

let promptText = null;
async function copyPrompt() {
  try {
    if (!promptText) {
      const r = await fetch("import-prompt.txt", { cache: "no-cache" });
      if (!r.ok) throw new Error(String(r.status));
      promptText = await r.text();
    }
  } catch {
    $("prompt-status").textContent = "Nie udało się wczytać polecenia. Odśwież stronę.";
    return;
  }
  loadVosk(); // the answer comes next: start the 0.5 MB list now
  await copyText(promptText, "prompt-status", "prompt-fallback", "prompt-text",
    "Skopiowano polecenie. Wklej je ze zdjęciem do czatu z AI.");
}

async function copyFix() {
  const idx = entries.map((e, i) => i).filter((i) => !entries[i].stray && statuses[i] && fixable(statuses[i]));
  const text = fixRequest(idx.map((i) => entries[i]), idx.map((i) => statuses[i]));
  if (!text) return;
  requested = idx.map((i) => entries[i].id);
  save();
  renderFixBox();
  await copyText(text, "fix-status", "fix-fallback", "fix-text",
    "Skopiowano. Wklej prośbę do tego samego czatu, a jego odpowiedź w pole poniżej.");
}

function pasteFix(text) {
  if (!parseText(text).some((l) => !l.stray)) return;
  entries = mergeFix(entries, requested, text, newId);
  requested = [];
  $("fix-status").textContent = "Poprawka wstawiona w miejsce złych linii.";
  loadVosk();
  refresh();
}

// ---------------------------------------------------------------- wiring

function wirePaste(form, onText) {
  const ta = form.querySelector("textarea");
  const take = () => {
    const text = ta.value;
    if (!text.trim()) return;
    ta.value = "";
    onText(text);
  };
  form.addEventListener("submit", (ev) => { ev.preventDefault(); take(); });
  ta.addEventListener("paste", () => setTimeout(take, 0)); // pasted = checked at once (D23)
}

async function start() {
  restore();
  render();
  try {
    base = await loadBase();
    rebuildData();
    entries = dropAutoWords(entries, data);
  } catch {
    showError("Nie udało się wczytać danych strony. Otwórz ją pod adresem frazo-app.github.io/tworz/ i odśwież.");
    return;
  }
  if (entries.length) loadVosk();
  refresh();
}

document.querySelectorAll("form.paste[data-way]").forEach((f) => wirePaste(f, (t) => addText(t, f.dataset.way)));
wirePaste($("fix-form"), pasteFix);
$("add-form").addEventListener("submit", (ev) => {
  ev.preventDefault();
  const en = clean($("add-en").value);
  if (!en) { $("add-en").focus(); return; }
  entries.push({ id: newId(), en, pl: clean($("add-pl").value), origin: "add" });
  $("add-en").value = "";
  $("add-pl").value = "";
  loadVosk();
  refresh();
  $("check-status").textContent = `Dodano: ${en}.`;
  $("add-en").focus();
});
$("copy-prompt").addEventListener("click", copyPrompt);
$("copy-fix").addEventListener("click", copyFix);
$("clear-all").addEventListener("click", () => {
  if (entries.length && !confirm("Usunąć całą listę?")) return;
  entries = [];
  requested = [];
  $("check-status").textContent = "";
  refresh();
});

// Ticket 06 (link, QR, card) reads the checked list and the blocklist through this, never through the DOM.
window.frazoDraft = {
  // the blocklist entries (en + pl) this page already loaded; null when it could not be loaded (no link then)
  blocklist: () => loadBase().then((b) => [...(b.blocklist.en || []), ...(b.blocklist.pl || [])], () => null),
  // how many tiles the preview draws for a sentence: its words that count
  tiles: (en) => contentWords(en, data).length,
  items: () => entries.map((e, i) => ({ ...e, ...statuses[i] })).filter((x) => x.status === "course" || x.status === "own"),
};

start();
