// Browser smoke test of the Assignment page (teacher-module 05): the real page in headless Chrome or Edge over the
// DevTools protocol, no npm package. Why: the ticket's acceptance is about the page, not the module (360 px and
// 1280 px without horizontal scroll, labels on every field, nothing fetched from another host, the draft surviving a
// reload, schoolbag/Hogwarts/7 words in the real list). Skipped when no browser is found (FRAZO_BROWSER=<exe> to
// point at one). FRAZO_SHOTS=<dir> also saves a screenshot per width, for a look by eye.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, extname, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const SITE = join(dirname(fileURLToPath(import.meta.url)), "..");
const BROWSERS = [process.env.FRAZO_BROWSER, "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/google-chrome", "/usr/bin/chromium"]
  .filter(Boolean);
const BROWSER = BROWSERS.find((p) => existsSync(p));
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".txt": "text/plain; charset=utf-8", ".gz": "application/gzip", ".svg": "image/svg+xml", ".png": "image/png", ".woff": "font/woff" };

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function serve() {
  const server = createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (p.endsWith("/")) p += "index.html";
    const file = normalize(join(SITE, p));
    if (!file.startsWith(normalize(SITE)) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream" });
    res.end(readFileSync(file));
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server)));
}

async function browser() {
  const dir = mkdtempSync(join(tmpdir(), "frazo-cdp-"));
  const proc = spawn(BROWSER, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${dir}`, "--no-first-run",
    "--disable-extensions", "--disable-gpu", "about:blank"], { stdio: "ignore" });
  const portFile = join(dir, "DevToolsActivePort");
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await wait(100);
  const port = readFileSync(portFile, "utf8").split("\n")[0].trim();
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  let id = 0;
  const pending = new Map();
  const events = [];
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); } else events.push(msg);
  });
  const send = (method, params = {}) => new Promise((r) => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); })
    .then((m) => { if (m.error) throw new Error(`${method}: ${m.error.message}`); return m.result; });
  const evaluate = async (expr) => (await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true })).result.value;
  const close = async () => { ws.close(); proc.kill(); await wait(300); try { rmSync(dir, { recursive: true, force: true }); } catch { /* locked */ } };
  return { send, evaluate, events, close };
}

const LIST = [
  "1. pencil - ołówek",
  "2. schoolbag - tornister",
  "3. Hogwarts",
  "4. My new pencil case is on desk - Mój nowy piórnik jest na biurku",
  "5. I have got a pencil case. - Mam piórnik.",
  "6. glue stick",
].join("\n");

// rows as the author sees them: [chip, English, note]
const ROWS = `[...document.querySelectorAll('#rows .row')].map((r) => [r.querySelector('.chip').textContent,
  r.querySelector('input').value, r.querySelector('.note')?.textContent ?? '', !!r.querySelector('.act-split')])`;
const SETTLED = `new Promise((ok) => { const t0 = Date.now(); (function poll() {
  const busy = [...document.querySelectorAll('#rows .chip')].some((c) => c.textContent === 'sprawdzam');
  if ((!busy && document.querySelectorAll('#rows .row').length) || Date.now() - t0 > 8000) ok(true); else setTimeout(poll, 50); })(); })`;

test("the page at 360 and 1280 px: checked list, no horizontal scroll, labels, no other host, draft kept", { skip: !BROWSER && "no Chrome/Edge" }, async () => {
  const server = await serve();
  const origin = `http://127.0.0.1:${server.address().port}`;
  const b = await browser();
  try {
    await b.send("Network.enable");
    await b.send("Page.enable");
    await b.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await b.send("Page.navigate", { url: `${origin}/tworz/` });
    await wait(800);
    await b.evaluate(`(() => { const t = document.getElementById('paste-list'); t.value = ${JSON.stringify(LIST)};
      t.form.requestSubmit(); })()`);
    await b.evaluate(SETTLED);
    const rows = await b.evaluate(ROWS);
    const row = (en) => rows.find((r) => r[1] === en) || assert.fail(`no row ${en}: ${JSON.stringify(rows)}`);
    assert.equal(row("pencil")[0], "z kursu");
    assert.deepEqual([row("schoolbag")[0], row("schoolbag")[3]], ["do poprawy", true]);
    assert.equal(row("Hogwarts")[0], "do poprawy");
    assert.match(row("Hogwarts")[2], /imię/);
    assert.match(row("My new pencil case is on desk")[2], /skróć do 6 słów/);
    assert.match(row("glue stick")[2], /brak polskiego/);
    // ticket 23: a sentence adds no words by itself; the page offers them, and adding is the author's click
    assert.equal(row("I have got a pencil case.")[0], "własne");
    assert.match(row("I have got a pencil case.")[2], /z kafelkami/);
    assert.match(row("I have got a pencil case.")[2], /spoza listy: have, case$/);
    assert.equal(rows.some((r) => r[1] === "have"), false);
    await b.evaluate(`document.querySelector('.act-words').click()`);
    await b.evaluate(SETTLED);
    const added = await b.evaluate(ROWS);
    assert.deepEqual(added.filter((r) => /dodane ze zdania/.test(r[2] || "")).map((r) => r[1]), ["have", "case"]);
    assert.ok(added.findIndex((r) => r[1] === "have") < added.findIndex((r) => r[1] === "I have got a pencil case."));

    // the split offer rewrites the line
    await b.evaluate(`document.querySelector('.act-split').click()`);
    await b.evaluate(SETTLED);
    assert.ok((await b.evaluate(ROWS)).some((r) => r[1] === "school bag"), "split applied");

    assert.equal(await b.evaluate(`document.getElementById('fix-form').offsetParent`), null, "no fix box before a request");
    assert.doesNotMatch(row("My new pencil case is on desk")[2], /spoza listy/, "a sentence to fix lists no missing words");
    // labels on every field
    const unlabelled = await b.evaluate(`[...document.querySelectorAll('input, textarea')].filter((f) => !f.closest('[hidden]')
      && !f.getAttribute('aria-label') && !(f.id && document.querySelector('label[for="' + f.id + '"]'))).map((f) => f.outerHTML)`);
    assert.deepEqual(unlabelled, []);
    // no emoji anywhere on the page (D35)
    assert.equal(await b.evaluate(`/[\\u{1F000}-\\u{1FAFF}\\u{2600}-\\u{27BF}]/u.test(document.body.innerText)`), false);

    for (const width of [1280, 360]) {
      await b.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
      await wait(300);
      const [sw, iw] = await b.evaluate(`[document.documentElement.scrollWidth, window.innerWidth]`);
      assert.ok(sw <= iw, `${width}px: scrollWidth ${sw} > ${iw}`);
      if (process.env.FRAZO_SHOTS) {
        const h = await b.evaluate(`document.documentElement.scrollHeight`);
        await b.send("Emulation.setDeviceMetricsOverride", { width, height: Math.min(h, 4000), deviceScaleFactor: 1, mobile: width < 600 });
        await wait(300);
        const shot = await b.send("Page.captureScreenshot", { format: "png" });
        writeFileSync(join(process.env.FRAZO_SHOTS, `tworz-${width}.png`), Buffer.from(shot.data, "base64"));
        await b.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
      }
    }

    // the draft survives a reload
    const before = (await b.evaluate(ROWS)).map((r) => r[1]);
    await b.send("Page.reload");
    await wait(800);
    await b.evaluate(SETTLED);
    assert.deepEqual((await b.evaluate(ROWS)).map((r) => r[1]), before);

    // nothing but this site's own files
    const urls = b.events.filter((e) => e.method === "Network.requestWillBeSent").map((e) => e.params.request.url);
    const foreign = urls.filter((u) => !u.startsWith(origin) && !u.startsWith("data:"));
    assert.deepEqual(foreign, []);
    assert.ok(urls.some((u) => u.endsWith("vosk-known.txt.gz")), "the Vosk list was loaded");
  } finally {
    await b.close();
    server.close();
  }
});

// ---------------------------------------------------------------- teacher-module 06: due date, signature, link, QR, card

const SEND_LIST = ["pencil - ołówek", "ruler - linijka", "rubber - gumka", "glue stick - klej w sztyfcie", "sharpener - temperówka",
  "pencil case - piórnik", "I have a red pencil - Mam czerwony ołówek", "crayon - kredka", "scissors - nożyczki",
  "notebook - zeszyt", "desk - ławka", "chair - krzesło"].join("\n");
const PHONE_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36";

async function page(b, origin, width, ua) {
  await b.send("Network.enable");
  await b.send("Page.enable");
  if (ua) await b.send("Emulation.setUserAgentOverride", { userAgent: ua });
  await b.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
  await b.send("Page.navigate", { url: `${origin}/tworz/` });
  await wait(800);
  await b.evaluate(`localStorage.clear()`);
}

async function paste(b, text) {
  await b.evaluate(`(() => { const t = document.getElementById('paste-list'); t.value = ${JSON.stringify(text)}; t.form.requestSubmit(); })()`);
  await b.evaluate(SETTLED);
  await wait(200);
}

const SET = (id, value) => `(() => { const f = document.getElementById(${JSON.stringify(id)}); f.value = ${JSON.stringify(value)};
  f.dispatchEvent(new Event('input', { bubbles: true })); })()`;
const MAKE = `(async () => { document.getElementById('make-link').click(); await new Promise((r) => setTimeout(r, 300));
  return [document.getElementById('send-out').hidden ? null : document.getElementById('link-text').value,
    document.getElementById('send-error').textContent]; })()`;
const CLICK = (id) => `document.getElementById(${JSON.stringify(id)}).click()`;

test("06 at 360 px on a phone: date a week ahead, signature, link of the checked list, QR, card, Zmień, Otwórz we Frazo", { skip: !BROWSER && "no Chrome/Edge" }, async () => {
  const { decode, defaultDue } = await import("./link.js");
  const blocklist = JSON.parse(readFileSync(join(SITE, "tworz/data/blocklist.json"), "utf8"));
  const server = await serve();
  const origin = `http://127.0.0.1:${server.address().port}`;
  const b = await browser();
  try {
    await page(b, origin, 360, PHONE_UA);
    assert.equal(await b.evaluate(`document.getElementById('wysylka').hidden`), true, "no send step for an empty list");
    await paste(b, SEND_LIST);
    const items = await b.evaluate(`window.frazoDraft.items().map((x) => x.en)`);
    assert.ok(items.length >= 10, `checked: ${items}`);
    assert.equal(await b.evaluate(`document.getElementById('wysylka').hidden`), false);
    assert.equal(await b.evaluate(`document.getElementById('due').value`), defaultDue());
    assert.equal(await b.evaluate(`document.querySelector('[id^=child], [name*=child], [id*=dziecko]')`), null, "no child field");

    // a blocklisted signature is refused, and the word is not echoed
    const bad = blocklist.en.find((e) => !e.endsWith("*") && /^[a-z]+$/.test(e));
    await b.evaluate(SET("signature", `Pani ${bad}`));
    const [refusedLink, refusedMsg] = await b.evaluate(MAKE);
    assert.equal(refusedLink, null);
    assert.match(refusedMsg, /Niedozwolone słowo/);
    assert.ok(!refusedMsg.toLowerCase().includes(bad), "the word is not echoed");
    // too long
    await b.evaluate(SET("signature", "x".repeat(61)));
    assert.equal((await b.evaluate(MAKE))[0], null);

    await b.evaluate(SET("signature", "Pani Ania"));
    const [link, msg] = await b.evaluate(MAKE);
    assert.ok(link, `no link: ${msg}`);
    const got = decode(link, [...blocklist.en, ...blocklist.pl]);
    assert.equal(got.signature, "Pani Ania");
    assert.equal(got.due, defaultDue());
    assert.equal(got.items.length, items.length);
    assert.equal(await b.evaluate(`document.querySelectorAll('#pc-code svg path').length`), 1, "QR on the card");
    assert.equal(await b.evaluate(`document.getElementById('qr-too-long').hidden`), true);
    assert.equal(await b.evaluate(`document.getElementById('open-frazo').hidden`), false, "Otwórz we Frazo on a phone");
    assert.equal(await b.evaluate(`document.getElementById('open-frazo').href`), link);
    assert.equal(await b.evaluate(`document.querySelectorAll('#pc-list li').length`), items.length);
    assert.match(await b.evaluate(`document.getElementById('print-card').innerText`), /Zeskanuj aparatem telefonu rodzica/);
    assert.match(await b.evaluate(`document.getElementById('ph-pl').textContent`), /ołówek/);
    assert.match(await b.evaluate(`document.body.innerText`), /Rodzic zobaczy Twoje imię i całą listę przed przyjęciem/);
    const [sw, iw] = await b.evaluate(`[document.documentElement.scrollWidth, window.innerWidth]`);
    assert.ok(sw <= iw, `360px: scrollWidth ${sw} > ${iw}`);
    assert.equal(await b.evaluate(`/[\\u{1F000}-\\u{1FAFF}\\u{2600}-\\u{27BF}]/u.test(document.body.innerText)`), false);
    if (process.env.FRAZO_SHOTS) {
      const h = await b.evaluate(`document.documentElement.scrollHeight`);
      await b.send("Emulation.setDeviceMetricsOverride", { width: 360, height: Math.min(h, 6000), deviceScaleFactor: 1, mobile: true });
      await wait(300);
      writeFileSync(join(process.env.FRAZO_SHOTS, "tworz-06-360.png"), Buffer.from((await b.send("Page.captureScreenshot", { format: "png" })).data, "base64"));
      await b.send("Emulation.setDeviceMetricsOverride", { width: 360, height: 900, deviceScaleFactor: 1, mobile: true });
    }

    // Zmień: a new date keeps the Assignment id; a new list after "nowe zadanie" gets a new one
    const id = got.assignmentId;
    await b.evaluate(CLICK("change"));
    await b.evaluate(CLICK("change-same"));
    await b.evaluate(SET("due", "2099-01-15"));
    const [link2] = await b.evaluate(MAKE);
    assert.equal(decode(link2).assignmentId, id, "same Assignment, new date");
    assert.equal(decode(link2).due, "2099-01-15");
    await b.evaluate(CLICK("change"));
    await b.evaluate(CLICK("change-new"));
    const [link3] = await b.evaluate(MAKE);
    assert.notEqual(decode(link3).assignmentId, id, "a new Assignment");
    // a list changed under a link on screen takes the link away
    await paste(b, "window - okno");
    assert.equal(await b.evaluate(`document.getElementById('send-out').hidden`), true, "stale link hidden");
  } finally {
    await b.close();
    server.close();
  }
});

test("06 on a computer: no Otwórz we Frazo; the card of 40 items prints on one A4 page, 12 items within A5", { skip: !BROWSER && "no Chrome/Edge" }, async () => {
  const course = JSON.parse(readFileSync(join(SITE, "tworz/data/course.json"), "utf8"));
  const words = course.items.filter((x) => x.k === "w" && x.en.length > 5).slice(0, 40).map((x) => `${x.en} - słowo po polsku ${x.id}`);
  const server = await serve();
  const origin = `http://127.0.0.1:${server.address().port}`;
  const b = await browser();
  try {
    await page(b, origin, 1280);
    for (const [n, pages] of [[12, 1], [40, 1]]) {
      await b.evaluate(`localStorage.clear()`);
      await b.send("Page.reload");
      await wait(800);
      await paste(b, words.slice(0, n).join("\n"));
      assert.equal(await b.evaluate(`window.frazoDraft.items().length`), n);
      await b.evaluate(SET("signature", "Sprawdzian w piątek"));
      const [link, msg] = await b.evaluate(MAKE);
      assert.ok(link, `no link: ${msg}`);
      assert.equal(await b.evaluate(`document.getElementById('open-frazo').hidden`), true, "hidden on a computer");
      await b.send("Emulation.setEmulatedMedia", { media: "print" });
      const [cardH, visible] = await b.evaluate(`[document.getElementById('print-card').getBoundingClientRect().height,
        [...document.body.querySelectorAll('.top, .foot, .intro, .layout, .send-grid')].filter((e) => e.offsetParent).length]`);
      await b.send("Emulation.setEmulatedMedia", { media: "" });
      assert.equal(visible, 0, "only the card prints");
      if (n === 12) assert.ok(cardH <= (210 * 96) / 25.4, `12 items: card ${cardH}px is taller than A5`);
      const pdf = Buffer.from((await b.send("Page.printToPDF", { paperWidth: 8.27, paperHeight: 11.69, preferCSSPageSize: true })).data, "base64");
      const count = (pdf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) || []).length;
      assert.equal(count, pages, `${n} items: ${count} pages`);
      if (process.env.FRAZO_SHOTS) writeFileSync(join(process.env.FRAZO_SHOTS, `tworz-06-card-${n}.pdf`), pdf);
    }
  } finally {
    await b.close();
    server.close();
  }
});

// ---------------------------------------------------------------- ticket 07: Groups, backup, results

/** A parent's result message (formats.md 5.1) for the page test: full text, or the link only. */
function resultMessage({ id, due, today, name, names, states, hardest, cutLink = false, quoted = false, linkOnly = false }) {
  const pl = (iso) => iso.split("-").reverse().join(".");
  const compact = `2~${id}~${due.replaceAll("-", "")}~${today.replaceAll("-", "")}~${states.join(".")}${hardest.length ? `~${hardest.join(".")}` : ""}`;
  const link = `https://frazo-app.github.io/tworz/#r=${compact}`;
  if (linkOnly) return link;
  const lines = names.map((n, k) => {
    const s = states[k];
    if (s === "x") return `${n}: jeszcze nie było`;
    const date = `${s.slice(7, 9)}.${s.slice(5, 7)}`;
    const misses = Number(s.slice(9) || 0);
    return `${n}: ${date}, ${{ s: "samo", h: "z podpowiedzią", b: "ostatnio z błędem", n: "jeszcze bez odpowiedzi" }[s[0]]}, ${misses} ${misses === 1 ? "błąd" : "błędów"}`;
  });
  const met = states.filter((s) => s !== "x").length;
  const text = ["Frazo: wynik Zadania", "Zadanie: Pani Ania", `Imię: ${name}`, `Termin: ${pl(due)}`, `Stan na: ${pl(today)}`,
    `Poznane słowa: ${met} z ${states.length}`, "", ...lines, "",
    `Do sprawdzenia na lekcji: ${hardest.map((k) => names[k - 1]).join(", ")}`, "",
    cutLink ? link.replace(/(.{60})/, "$1\n") : link].join("\n");
  return quoted ? text.split("\n").map((l) => `> ${l}`).join("\n").replace("> Frazo", "> „Frazo") + "”" : text;
}

const TABLE = `[...document.querySelectorAll('#group-list .assignment')].map((a) => [a.querySelector('h4').textContent,
  a.querySelector('.counted').textContent, [...a.querySelectorAll('tbody tr')].map((tr) => [...tr.cells].map((c) => c.textContent))])`;

test("07: no Group and no data works; a made link goes into the history; three messages give the table; backup restores it; nothing sent", { skip: !BROWSER && "no Chrome/Edge" }, async () => {
  const { decode } = await import("./link.js");
  const server = await serve();
  const origin = `http://127.0.0.1:${server.address().port}`;
  const b = await browser();
  const shots = process.env.FRAZO_SHOTS;
  try {
    await b.send("Runtime.enable");
    await page(b, origin, 360, PHONE_UA);
    await b.send("Page.reload");
    await wait(800);
    // nothing stored, no Group: the section is there, quiet, and says where the data stays
    assert.equal(await b.evaluate(`document.getElementById('grupy').hidden`), false);
    assert.match(await b.evaluate(`document.getElementById('grupy').innerText`), /Dane zostają w tej przeglądarce\. Nic nie wysyłamy\./);
    assert.equal(await b.evaluate(`document.getElementById('send-group-field').hidden`), true, "no Group picker without Groups");
    assert.equal(await b.evaluate(`document.getElementById('backup-banner').hidden`), true);

    // a Group, then a link made into it
    await b.evaluate(CLICK("new-group"));
    await b.evaluate(SET("group-name", "4b · angielski"));
    await b.evaluate(`document.getElementById('group-form').requestSubmit()`);
    await paste(b, SEND_LIST);
    const names = await b.evaluate(`window.frazoDraft.items().map((x) => x.en)`);
    await b.evaluate(SET("signature", "Pani Ania"));
    await b.evaluate(`(() => { const s = document.getElementById('send-group'); s.value = s.options[1].value; })()`);
    const [link] = await b.evaluate(MAKE);
    const { assignmentId: id, due } = decode(link);
    let table = await b.evaluate(TABLE);
    assert.deepEqual(table, [["Pani Ania", "wyniki: 0", []]]);
    assert.equal(await b.evaluate(`document.querySelector('#group-list details[data-group]:not([data-group=""]) .assignment') !== null`), true, "in its Group");

    // three real-looking messages at once: full, Librus-quoted with the link broken by a line break, link only
    const n = names.length;
    const d = (k) => due.replace(/\d\d$/, String(k).padStart(2, "0"));
    const all = (f) => Array.from({ length: n }, (_, k) => f(k));
    const ola = resultMessage({ id, due, today: d(10), name: "Ola K.", names, hardest: [2, 1],
      states: all((k) => (k === 0 ? `h${d(2).replaceAll("-", "")}1` : k === 1 ? `b${d(3).replaceAll("-", "")}2` : k < 6 ? `s${d(4).replaceAll("-", "")}` : "x")) });
    const franek = resultMessage({ id, due, today: d(9), name: "Franek", names, hardest: [2], cutLink: true, quoted: true,
      states: all((k) => (k === 1 ? `b${d(5).replaceAll("-", "")}3` : `s${d(5).replaceAll("-", "")}`)) });
    const bare = resultMessage({ id, due, today: d(8), names, hardest: [3], linkOnly: true,
      states: all((k) => (k === 2 ? `h${d(6).replaceAll("-", "")}1` : "x")) });
    await b.evaluate(`(() => { document.getElementById('paste-results').value = ${JSON.stringify([ola, franek, bare].join("\n\n"))};
      document.getElementById('results-form').requestSubmit(); })()`);
    await wait(200);
    assert.match(await b.evaluate(`document.getElementById('results-status').textContent`), /Dodano: Ola K\., Franek, bez imienia\./);
    await b.evaluate(`(() => { const f = document.querySelector('#group-list input[type=number]'); f.value = '14'; f.dispatchEvent(new Event('change')); })()`);
    table = await b.evaluate(TABLE);
    assert.equal(table.length, 1);
    assert.equal(table[0][1], "wyniki: 3 z 14");
    assert.deepEqual(table[0][2].map((r) => [r[0], r[1], r[2]]), [
      ["Franek", `${n}/${n}`, names[1]],
      ["Ola K.", `6/${n}`, `${names[1]}, ${names[0]}`],
      ["bez imienia", `1/${n}`, names[2]],
    ]);
    const hardest = await b.evaluate(`[...document.querySelectorAll('.hardest-group li')].map((li) => li.textContent)`);
    assert.equal(hardest[0], `${names[1]} trudne dla 2 dzieci`);
    // the same paste again changes nothing
    await b.evaluate(`(() => { document.getElementById('paste-results').value = ${JSON.stringify(ola)}; document.getElementById('results-form').requestSubmit(); })()`);
    await wait(100);
    assert.deepEqual(await b.evaluate(TABLE), table);
    const [sw, iw] = await b.evaluate(`[document.documentElement.scrollWidth, window.innerWidth]`);
    assert.ok(sw <= iw, `360px: scrollWidth ${sw} > ${iw}`);
    assert.equal(await b.evaluate(`/[\\u{1F000}-\\u{1FAFF}\\u{2600}-\\u{27BF}]/u.test(document.body.innerText)`), false);
    if (shots) {
      const h = await b.evaluate(`document.documentElement.scrollHeight`);
      await b.send("Emulation.setDeviceMetricsOverride", { width: 360, height: Math.min(h, 9000), deviceScaleFactor: 1, mobile: true });
      await wait(300);
      writeFileSync(join(shots, "tworz-07-360.png"), Buffer.from((await b.send("Page.captureScreenshot", { format: "png" })).data, "base64"));
      await b.send("Emulation.setDeviceMetricsOverride", { width: 360, height: 900, deviceScaleFactor: 1, mobile: true });
    }

    // Zapisz kopię: the file (caught at the Blob), its name has no child's name
    await b.evaluate(`(() => { window.__saved = null; const orig = URL.createObjectURL;
      URL.createObjectURL = (blob) => { blob.text().then((t) => { window.__saved = t; }); return orig(blob); };
      HTMLAnchorElement.prototype.click = function () { window.__name = this.download; }; })()`);
    await b.evaluate(CLICK("save-backup"));
    await wait(200);
    const file = await b.evaluate(`window.__saved`);
    assert.match(await b.evaluate(`window.__name`), /^frazo-zadania-kopia-\d{4}-\d\d-\d\d\.json$/);
    assert.ok(file && file.includes("Ola K."));

    // clear the browser's storage: nothing left; load the backup: the same table
    await b.evaluate(`localStorage.clear()`);
    await b.send("Page.reload");
    await wait(800);
    assert.deepEqual(await b.evaluate(TABLE), []);
    const dir = mkdtempSync(join(tmpdir(), "frazo-backup-"));
    const path = join(dir, "kopia.json");
    writeFileSync(path, file);
    const { root } = await b.send("DOM.getDocument");
    const { nodeId } = await b.send("DOM.querySelector", { nodeId: root.nodeId, selector: "#load-backup" });
    await b.send("DOM.setFileInputFiles", { nodeId, files: [path] });
    for (let i = 0; i < 100 && !(await b.evaluate(`document.getElementById('backup-status').textContent`)); i++) await wait(100);
    assert.deepEqual(await b.evaluate(TABLE), table, "restored exactly");
    assert.match(await b.evaluate(`document.getElementById('group-list').innerText`), /4b · angielski/);
    // loading it twice does not duplicate
    await b.send("DOM.setFileInputFiles", { nodeId, files: [path] });
    await wait(400);
    assert.deepEqual(await b.evaluate(TABLE), table);
    // a newer file is refused in plain words
    writeFileSync(path, file.replace('"version": 1', '"version": 2'));
    await b.send("DOM.setFileInputFiles", { nodeId, files: [path] });
    await wait(400);
    assert.match(await b.evaluate(`document.getElementById('backup-status').textContent`), /nowszej wersji strony/);
    rmSync(dir, { recursive: true, force: true });

    // history lost, no backup: a pasted result still shows that Assignment's items
    await b.evaluate(`localStorage.clear()`);
    await b.send("Page.reload");
    await wait(800);
    await b.evaluate(`(() => { document.getElementById('paste-results').value = ${JSON.stringify(ola)}; document.getElementById('results-form').requestSubmit(); })()`);
    await wait(200);
    const lost = await b.evaluate(TABLE);
    assert.equal(lost.length, 1);
    assert.deepEqual(lost[0][2].map((r) => r[2]), [`${names[1]}, ${names[0]}`]);

    // storage switched off: the page says so and still works
    await b.evaluate(`(() => { Storage.prototype.setItem = () => { throw new Error("off"); }; })()`);
    await b.evaluate(CLICK("new-group"));
    await b.evaluate(SET("group-name", "Korepetycje"));
    await b.evaluate(`document.getElementById('group-form').requestSubmit()`);
    assert.equal(await b.evaluate(`document.getElementById('storage-off').hidden`), false);
    assert.match(await b.evaluate(`document.getElementById('group-list').innerText`), /Korepetycje/);

    // nothing sent anywhere: every request went to the page's own origin; no script error
    const urls = b.events.filter((e) => e.method === "Network.requestWillBeSent").map((e) => e.params.request.url);
    const foreign = urls.filter((u) => !u.startsWith(origin) && !u.startsWith("data:") && !u.startsWith("blob:"));
    assert.deepEqual(foreign, []);
    const errors = b.events.filter((e) => e.method === "Runtime.exceptionThrown").map((e) => e.params.exceptionDetails.exception?.description);
    assert.deepEqual(errors, []);
  } finally {
    await b.close();
    server.close();
  }
});

// ---------------------------------------------------------------- ticket 21: a long list with unit headings

test("24: 60 words in 3 units are one Assignment: one link, one card, no code; over 150 the page says so", { skip: !BROWSER && "no Chrome/Edge" }, async () => {
  const { decode } = await import("./link.js");
  const course = JSON.parse(readFileSync(join(SITE, "tworz/data/course.json"), "utf8"));
  const all = course.items.filter((x) => x.k === "w" && /^[a-z]{4,}$/.test(x.en)).map((x) => `${x.en} | słowo ${x.id}`);
  const own = Array.from({ length: 30 }, (_, i) => `sharpener ${["red", "blue", "green", "black", "white", "big"][i % 6]} ${["one", "two", "three", "four", "five"][Math.floor(i / 6)]} | temperówka ${i}`);
  const answer = ["# Unit 1", ...all.slice(0, 22), "# Unit 2", ...own, "# Unit 3", ...all.slice(22, 30)].join("\n");
  const server = await serve();
  const origin = `http://127.0.0.1:${server.address().port}`;
  const b = await browser();
  const fresh = async (text, saved = {}) => {
    await b.evaluate(`localStorage.clear(); for (const [k, v] of Object.entries(${JSON.stringify(saved)})) localStorage.setItem(k, JSON.stringify(v))`);
    await b.send("Page.reload");
    await wait(800);
    if (text) await b.evaluate(`(() => { const t = document.getElementById('paste-ai'); t.value = ${JSON.stringify(text)}; t.form.requestSubmit(); })()`);
    await b.evaluate(SETTLED);
    await wait(200);
  };
  const pages = async () => ((Buffer.from((await b.send("Page.printToPDF", { paperWidth: 8.27, paperHeight: 11.69, preferCSSPageSize: true })).data, "base64"))
    .toString("latin1").match(/\/Type\s*\/Page[^s]/g) || []).length;
  try {
    await b.send("Runtime.enable");
    await page(b, origin, 1280);
    await fresh(answer);
    assert.deepEqual(await b.evaluate(`[...document.querySelectorAll('#rows .is-heading h3')].map((h) => h.textContent)`), ["Unit 1", "Unit 2", "Unit 3"]);
    assert.equal(await b.evaluate(`document.getElementById('send-count').textContent`), "Do Zadania wejdzie 60 pozycji z listy.");
    await b.evaluate(SET("signature", "Pani Ania"));
    const [link, msg] = await b.evaluate(MAKE);
    assert.ok(link, `no link: ${msg}`);
    assert.equal(decode(link).items.length, 60);
    assert.deepEqual(await b.evaluate(`[document.querySelectorAll('.send-out').length, document.querySelectorAll('.print-card').length,
      document.querySelectorAll('#pc-list li').length]`), [1, 1, 60]);
    // too long for a code: no code on the page or the card, the link stays, nobody is told to divide the list
    assert.deepEqual(await b.evaluate(`[document.getElementById('qr-too-long').hidden, document.getElementById('pc-qr').hidden,
      document.querySelectorAll('#pc-code svg').length, document.getElementById('pc-no-qr').hidden]`), [false, true, 0, false]);
    assert.equal(await b.evaluate(`[...document.querySelectorAll('#group-list button')].some((x) => /kod QR/.test(x.textContent))`), false, "no code in the history either");
    assert.doesNotMatch(await b.evaluate(`document.body.innerText`), /podziel na|podzieli|kilka Zadań|2 Zadania|część/i);

    // the same list with a new date is the same Assignment
    await b.evaluate(CLICK("change"));
    await b.evaluate(CLICK("change-same"));
    await b.evaluate(SET("due", "2099-01-15"));
    assert.equal(decode((await b.evaluate(MAKE))[0]).assignmentId, decode(link).assignmentId);
    await paste(b, "window - okno");
    assert.equal(await b.evaluate(`document.getElementById('send-out').hidden`), true, "a stale link is taken away");

    // 150 items: one link, every item on the printed card; 151: said plainly, no link
    await fresh(all.slice(0, 150).join("\n"));
    await b.evaluate(SET("signature", "Pani Ania"));
    assert.equal(decode((await b.evaluate(MAKE))[0]).items.length, 150);
    const n = await pages();
    assert.ok(n >= 1 && n <= 3, `${n} pages`);
    await fresh(all.slice(0, 151).join("\n"));
    const over = "Na liście jest 151 pozycji, a Zadanie mieści najwyżej 150. Usuń 1 pozycję.";
    assert.equal(await b.evaluate(`document.getElementById('send-count').textContent`), over);
    await b.evaluate(SET("signature", "Pani Ania"));
    assert.deepEqual(await b.evaluate(MAKE), [null, over]);

    // what the version that divided lists saved still opens: the draft (without the words it had added) and the last links
    await fresh("", {
      "frazo.tworz.draft.v1": { v: 1, requested: [], entries: [{ id: 1, en: "Unit 1", pl: "", heading: true }, { id: 2, en: "rabbit", pl: "", origin: "sentence", parent: 4 },
        { id: 4, en: "The rabbit is fast", pl: "Królik jest szybki", origin: "photo", dismissed: ["fast"] }] },
      "frazo.tworz.send.v1": { due: "2099-01-15", signature: "Pani Ania", sent: [{ assignmentId: "abcd1234", itemsKey: "[1]" }, { assignmentId: "abcd1235", itemsKey: "[2]" }] },
    });
    assert.deepEqual(await b.evaluate(`window.frazoDraft.items().map((x) => x.en)`), ["The rabbit is fast"]);
    const [alone, why] = await b.evaluate(MAKE);
    assert.ok(alone, `no link: ${why}`);
    assert.deepEqual(decode(alone).items.map((x) => [x.kind, x.en]), [["sentence", "The rabbit is fast"]]);
    // the preview shows a sentence as the sentence exercise, one tile per word that counts
    assert.equal(await b.evaluate(`document.querySelectorAll('#ph-tiles > span').length`), 2);
    assert.match(await b.evaluate(`document.querySelector('#phone-preview figcaption').textContent`), /Kafelki/);
    if (process.env.FRAZO_SHOTS) {
      const h = await b.evaluate(`document.documentElement.scrollHeight`);
      await b.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: Math.min(h, 4000), deviceScaleFactor: 1, mobile: false });
      await wait(300);
      writeFileSync(join(process.env.FRAZO_SHOTS, "tworz-24-sentence.png"), Buffer.from((await b.send("Page.captureScreenshot", { format: "png" })).data, "base64"));
    }

    const errors = b.events.filter((e) => e.method === "Runtime.exceptionThrown").map((e) => e.params.exceptionDetails.exception?.description);
    assert.deepEqual(errors, []);
  } finally {
    await b.close();
    server.close();
  }
});
