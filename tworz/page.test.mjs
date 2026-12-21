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
    assert.equal(row("have")[2], "dodane ze zdania", "a sentence adds its content words");
    assert.ok(rows.findIndex((r) => r[1] === "have") < rows.findIndex((r) => r[1] === "I have got a pencil case."));

    // the split offer rewrites the line
    await b.evaluate(`document.querySelector('.act-split').click()`);
    await b.evaluate(SETTLED);
    assert.ok((await b.evaluate(ROWS)).some((r) => r[1] === "school bag"), "split applied");

    assert.equal(await b.evaluate(`document.getElementById('fix-form').offsetParent`), null, "no fix box before a request");
    assert.doesNotMatch(row("My new pencil case is on desk")[2], /bez słowa/, "a sentence to fix lists no missing words");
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
