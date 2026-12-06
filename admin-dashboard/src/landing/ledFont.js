// Pixel text for the landing page's 3D curb: what its two LED matrix panels show.
// No imports beyond the LED colours, so Node's test runner can load it (npm run test:landing).
import { LED_COLORS } from "../theme.js";

// The two panels side by side, as one grid of LEDs (2 × 32 columns, 8 rows).
export const LED_COLS = 64;
export const LED_ROWS = 8;

// 5 × 7 capitals, one string of five 0/1 per row.
const GLYPHS = {
  A: "01110 10001 10001 11111 10001 10001 10001",
  B: "11110 10001 10001 11110 10001 10001 11110",
  C: "01110 10001 10000 10000 10000 10001 01110",
  D: "11110 10001 10001 10001 10001 10001 11110",
  E: "11111 10000 10000 11110 10000 10000 11111",
  F: "11111 10000 10000 11110 10000 10000 10000",
  G: "01110 10001 10000 10111 10001 10001 01111",
  H: "10001 10001 10001 11111 10001 10001 10001",
  I: "01110 00100 00100 00100 00100 00100 01110",
  J: "00111 00010 00010 00010 00010 10010 01100",
  K: "10001 10010 10100 11000 10100 10010 10001",
  L: "10000 10000 10000 10000 10000 10000 11111",
  M: "10001 11011 10101 10101 10001 10001 10001",
  N: "10001 10001 11001 10101 10011 10001 10001",
  O: "01110 10001 10001 10001 10001 10001 01110",
  P: "11110 10001 10001 11110 10000 10000 10000",
  Q: "01110 10001 10001 10001 10101 10010 01101",
  R: "11110 10001 10001 11110 10100 10010 10001",
  S: "01111 10000 10000 01110 00001 00001 11110",
  T: "11111 00100 00100 00100 00100 00100 00100",
  U: "10001 10001 10001 10001 10001 10001 01110",
  V: "10001 10001 10001 10001 10001 01010 00100",
  W: "10001 10001 10001 10101 10101 10101 01010",
  X: "10001 10001 01010 00100 01010 10001 10001",
  Y: "10001 10001 01010 00100 00100 00100 00100",
  Z: "11111 00001 00010 00100 01000 10000 11111",
  " ": "00000 00000 00000 00000 00000 00000 00000",
};
const GLYPH_W = 5;
const GAP = 1;

// Columns a text needs: 5 per letter plus 1 between letters.
export function ledTextWidth(text) {
  const n = String(text).length;
  return n ? n * (GLYPH_W + GAP) - GAP : 0;
}

// Which LEDs are lit for a text: a Uint8Array of LED_COLS × LED_ROWS (row by row),
// centred. Letters the font doesn't have are left blank.
export function ledPixels(text, cols = LED_COLS, rows = LED_ROWS) {
  const out = new Uint8Array(cols * rows);
  const s = String(text).toUpperCase();
  const left = Math.floor((cols - ledTextWidth(s)) / 2);
  const top = Math.floor((rows - 7) / 2);
  [...s].forEach((ch, i) => {
    const glyph = GLYPHS[ch];
    if (!glyph) return;
    glyph.split(" ").forEach((bits, r) => {
      [...bits].forEach((b, c) => {
        const x = left + i * (GLYPH_W + GAP) + c;
        const y = top + r;
        if (b === "1" && x >= 0 && x < cols && y >= 0 && y < rows) out[y * cols + x] = 1;
      });
    });
  });
  return out;
}

// What the model's panels show while "The curb" is on screen: one example per LED colour
// the app supports. The texts are examples of panel text a manager might set.
export const LED_MESSAGES = [
  { color: "green", text: "OPEN" },
  { color: "gold", text: "RESERVED" },
  { color: "blue", text: "STAFF" },
  { color: "red", text: "NO PARKING" },
  { color: "white", text: "VISITORS" },
];

// The hero's look: a free space.
export const LED_HERO = LED_MESSAGES[0];

export { LED_COLORS };
