// The vendored QR encoder (qr.js, Nayuki v1.8.0) makes codes that read back (teacher-module 06).
// The check is a decode by jsQR 1.4.0 (Apache-2.0), a decoder written separately from the encoder, from pixels at the
// size the printed card gives the code. jsQR is not vendored into the site (the page never needs it): point
// FRAZO_JSQR at its dist/jsQR.js (`npm pack jsqr@1.4.0` once, unpack anywhere, works offline after that); without
// it the decode test skips. A module-for-module comparison with segno 1.6.1 (Python) was tried and dropped: segno and
// Nayuki give different, both valid codes for the same link (jsQR reads both back to the same text), so a matrix
// compare tests the choice of the library, not that the code scans.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { qrMatrix, qrSvg } from "./qr.js";
import { encode } from "./link.js";

const LINK12 = "https://frazo-app.github.io/z/?v=2&a=k3x9q2ma&d=2027-01-15&t=Pani_Ania_Kowalska&i=w1c~p2a~w2s~w3f~s4k~w5b~w.sharpener.temper%C3%B3wka~w.pencil_case.pi%C3%B3rnik~w.rubber.gumka~w.glue_stick.klej_w_sztyfcie~s.I_have_a_red_pencil.Mam_czerwony_o%C5%82%C3%B3wek~s.Can_I_borrow_your_ruler%3F.Czy_mog%C4%99_po%C5%BCyczy%C4%87_twoj%C4%85_linijk%C4%99%3F";
test("the SVG has a 4-module quiet zone and one dark path", () => {
  const svg = qrSvg(LINK12);
  assert.match(svg, /viewBox="0 0 73 73"/); // version 12: 65 modules + 2 x 4
  assert.equal((svg.match(/<path /g) || []).length, 1);
});

test("a text that fits no QR code throws (the page then gives only the link)", () => {
  assert.throws(() => qrMatrix("x".repeat(3000)));
});

const JSQR = process.env.FRAZO_JSQR;
const jsQR = JSQR && existsSync(JSQR) ? createRequire(import.meta.url)(JSQR) : null;

/** RGBA pixels of a matrix, `scale` pixels per module, 4-module quiet zone. */
function pixels(m, scale) {
  const n = (m.length + 8) * scale;
  const data = new Uint8ClampedArray(n * n * 4).fill(255);
  m.forEach((row, y) => row.forEach((dark, x) => {
    if (!dark) return;
    for (let dy = 0; dy < scale; dy++) {
      for (let dx = 0; dx < scale; dx++) {
        const i = (((y + 4) * scale + dy) * n + (x + 4) * scale + dx) * 4;
        data[i] = data[i + 1] = data[i + 2] = 0;
      }
    }
  }));
  return { data, n };
}

function own(n, words) {
  return Array.from({ length: n }, (_, i) => ({ source: "own", kind: "word", en: `${words[i % words.length]} ${i}`, pl: `żółć ${i}` }));
}

test("jsQR reads the codes back: the 12-item link, and a link near the 1,000-character limit", { skip: !jsQR && "FRAZO_JSQR not set" }, () => {
  const long = encode({ assignmentId: "abcd1234", due: "2027-01-15", signature: "Pani Ania",
    items: own(23, ["pencil", "rubber", "ruler", "glue"]) }, []).link;
  assert.ok(long.length > 900 && long.length <= 1000, `long link ${long.length}`);
  for (const text of [LINK12, long]) {
    const m = qrMatrix(text);
    // 3 pixels per module: about what a phone camera sees of a 55 mm code at arm's length
    const { data, n } = pixels(m, 3);
    const got = jsQR(data, n, n);
    assert.ok(got, `no code found (${text.length} characters, ${m.length} modules)`);
    assert.equal(got.data, text);
  }
});

