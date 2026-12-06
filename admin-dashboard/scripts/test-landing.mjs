// The public landing page's 3D curb and copy rules.
//   npm run test:landing
// Also runs inside scripts/check-build.mjs for customer builds.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { LED_COLS, LED_ROWS, LED_HERO, LED_MESSAGES, ledPixels, ledTextWidth } from "../src/landing/ledFont.js";
import { LED_COLORS, LED_HEX } from "../src/theme.js";
import { CURB_TO_RECEIVER_BENCHMARK } from "../src/analytics/latencyBenchmarks.js";
import jsQR from "jsqr";
import { APP_DOWNLOAD_URL } from "../src/landing/appLink.js";
import { appQr, qrPath, QUIET_ZONE } from "./app-qr.mjs";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const LANDING = read("../src/pages/Landing.jsx");
const STORY = read("../src/landing/CurbStory.jsx");
const SCENE = read("../src/landing/curbScene.js");
// Everything a visitor can read on the page: the sources without their comments.
const stripComments = (src) => src.replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "");
const PAGE = [LANDING, STORY, SCENE].map(stripComments).join("\n");

const litColumns = (px) => {
  const cols = new Set();
  px.forEach((v, i) => { if (v) cols.add(i % LED_COLS); });
  return [...cols].sort((a, b) => a - b);
};

test("the panels cycle through exactly the five LED colors the app supports", () => {
  assert.deepEqual(LED_COLORS, ["red", "blue", "green", "gold", "white"]);
  assert.deepEqual(LED_MESSAGES.map((m) => m.color).sort(), [...LED_COLORS].sort());
  for (const m of LED_MESSAGES) assert.ok(LED_HEX[m.color], m.color);
});

test("the hero shows OPEN in green", () => {
  assert.deepEqual(LED_HERO, { color: "green", text: "OPEN" });
});

test("every message fits the two panels and the 16-character panel text limit", () => {
  assert.equal(LED_COLS, 64);
  assert.equal(LED_ROWS, 8);
  for (const m of LED_MESSAGES) {
    assert.ok(m.text.length <= 16, m.text);
    assert.ok(ledTextWidth(m.text) <= LED_COLS, m.text);
    const px = ledPixels(m.text);
    assert.equal(px.length, LED_COLS * LED_ROWS);
    // Every letter lights something (no glyph missing from the font).
    for (const ch of m.text.replace(/ /g, "")) assert.ok(ledPixels(ch).some(Boolean), `${ch} in ${m.text}`);
  }
});

test("text is centered across both panels", () => {
  const cols = litColumns(ledPixels("OPEN"));
  const w = ledTextWidth("OPEN");
  assert.equal(w, 23);
  assert.equal(cols[0], Math.floor((LED_COLS - w) / 2));
  assert.equal(cols.at(-1), cols[0] + w - 1);
});

test("lower case is shown as capitals, and unknown characters stay dark", () => {
  assert.deepEqual(ledPixels("open"), ledPixels("OPEN"));
  assert.ok(!ledPixels("@#?").some(Boolean));
  assert.ok(!ledPixels("").some(Boolean));
});

test("the 3D callouts name only the five parts", () => {
  const labels = [...STORY.matchAll(/label: "([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(labels, ["LED panel", "Ultrasonic sensor", "LoRa board", "Battery", "Wiring"]);
});

test("the 3D section says the model is illustrative", () => {
  assert.ok(STORY.includes("Illustrative model, not to scale."));
});

test("Three.js is only in curbScene.js, and only the landing story loads it, with import()", () => {
  const files = [];
  const walk = (dir) => readdirSync(new URL(dir, import.meta.url), { withFileTypes: true }).forEach((e) => {
    if (e.isDirectory()) walk(`${dir}${e.name}/`);
    else if (/\.(js|jsx)$/.test(e.name)) files.push(`${dir}${e.name}`);
  });
  walk("../src/");
  const importsThree = files.filter((f) => /from\s+["']three["']|import\(\s*["']three["']\s*\)/.test(read(f)));
  assert.deepEqual(importsThree, ["../src/landing/curbScene.js"]);
  const loadsScene = files.filter((f) => /curbScene/.test(read(f)) && f !== "../src/landing/curbScene.js");
  assert.deepEqual(loadsScene, ["../src/landing/CurbStory.jsx"]);
  assert.match(STORY, /import\(\s*"\.\/curbScene\.js"\s*\)/);
  assert.doesNotMatch(STORY, /^import[^\n]*curbScene/m);
});

test("the page is honest: no personal names, prices, battery life or accuracy claims", () => {
  assert.ok(!PAGE.includes(CURB_TO_RECEIVER_BENCHMARK.by), "the benchmark's author is named on the page");
  assert.doesNotMatch(PAGE, /\bHeltec\b/);
  assert.doesNotMatch(PAGE, /\$\s?\d|\bper (month|year|unit)\b/i);
  assert.doesNotMatch(PAGE, /battery life|\d+\s?(days|months|years) (of|on) (a )?battery/i);
  assert.doesNotMatch(PAGE, /\d+(\.\d+)?\s?%\s*(accura|precis|reliab)|accuracy of/i);
  assert.doesNotMatch(PAGE, /testimonial|trusted by|our customers/i);
});

test("the latency figure says what it is: a simulated benchmark, not measured on the curbs", () => {
  assert.match(LANDING, /Curb to Receiver, median/);
  assert.match(LANDING, /A simulated benchmark of \$\{B\.samples\} events, not measured on the curbs\./);
  assert.match(LANDING, /Receiver to Firebase is measured live/);
  // The number comes from the same file as the Analytics card, not a copy.
  assert.match(LANDING, /String\(B\.medianMs\)/);
});

// ---- Driver app QR code ----

// The module grid the page's SVG path draws (true = dark), quiet zone included.
function gridFromPath({ size, path }) {
  const grid = Array.from({ length: size }, () => Array(size).fill(false));
  for (const [, x, y, run] of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\3z/g)) {
    for (let i = 0; i < Number(run); i++) grid[Number(y)][Number(x) + i] = true;
  }
  assert.equal(path.replace(/M\d+ \d+h(\d+)v1h-\1z/g, ""), "", "the path holds only module runs");
  return grid;
}

// Draws the grid as pixels, the way a phone camera sees the page, and reads it back.
function decode(qr, px = 6) {
  const grid = gridFromPath(qr);
  const w = qr.size * px;
  const rgba = new Uint8ClampedArray(w * w * 4);
  for (let y = 0; y < w; y++) {
    for (let x = 0; x < w; x++) {
      const v = grid[Math.floor(y / px)][Math.floor(x / px)] ? 0 : 255;
      rgba.set([v, v, v, 255], (y * w + x) * 4);
    }
  }
  return jsQR(rgba, w, w)?.data ?? null;
}

test("the QR code on the page decodes to the configured app link", () => {
  assert.equal(APP_DOWNLOAD_URL, "https://github.com/ttrann2022-design/Smart_Curb/releases/latest");
  const qr = appQr();
  assert.equal(qr.text, APP_DOWNLOAD_URL);
  assert.equal(decode(qr), APP_DOWNLOAD_URL);
});

test("the decoder really checks the content: a different link decodes differently", () => {
  const other = qrPath("https://example.com/other");
  assert.equal(decode(other), "https://example.com/other");
  assert.notEqual(appQr().path, other.path);
});

test("the QR code has a 4-module quiet zone and black-on-white modules", () => {
  const qr = appQr();
  assert.ok(QUIET_ZONE >= 4);
  const grid = gridFromPath(qr);
  const n = qr.size;
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < QUIET_ZONE; k++) {
      assert.ok(!grid[k][i] && !grid[n - 1 - k][i] && !grid[i][k] && !grid[i][n - 1 - k], `quiet zone at ${i},${k}`);
    }
  }
  assert.equal(qr.dark, "#000000");
  assert.equal(qr.light, "#FFFFFF");
});

test("the page uses the generated QR and the configured link, and shows no account name", () => {
  assert.match(LANDING, /import appQr from "virtual:app-qr";/);
  assert.match(LANDING, /href=\{APP_DOWNLOAD_URL\}/);
  assert.match(LANDING, />Get the driver app</);
  assert.match(LANDING, />Android app \(APK download\)</);
  assert.match(read("../vite.config.js"), /appQrPlugin\(\)/);
  // The link text is a description, not the raw URL with the repository owner's account.
  assert.ok(!PAGE.includes(new URL(APP_DOWNLOAD_URL).pathname.split("/")[1]));
});

test("the page uses American spelling", () => {
  // `PAGE` is the visible copy (comments stripped); attribute names like aria-labelledby are code.
  const copy = PAGE.replace(/aria-labelledby/g, "");
  for (const word of ["colour", "centre", "centred", "metre", "organis", "favourite", "behaviour", "grey", "licence", "labelled"]) {
    assert.doesNotMatch(copy, new RegExp(word, "i"), word);
  }
});
