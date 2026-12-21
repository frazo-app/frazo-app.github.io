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
