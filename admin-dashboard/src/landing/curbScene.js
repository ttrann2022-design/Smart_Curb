// The landing page's 3D curb, built from code: no model files, no photos.
// Loaded only by src/landing/CurbStory.jsx with import(), so Three.js stays in its
// own chunk that only the public landing page fetches.
//
// Shape follows the real unit: a long, low laser-cut MDF box with a sloped front,
// finger-jointed edges, feet cut into the base, a lid, two LED matrix panels on the
// front with a round ultrasonic sensor lens above the gap between them, and inside a
// battery, a LoRa board on four standoffs, a small power/wiring board and cables.
// Illustrative, not to scale.
import {
  ACESFilmicToneMapping, AdditiveBlending, BoxGeometry, CanvasTexture, CatmullRomCurve3, Color,
  CylinderGeometry, DirectionalLight, ExtrudeGeometry, Group, HemisphereLight, InstancedMesh,
  Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry,
  PointLight, Quaternion, RepeatWrapping, Scene, Shape, SRGBColorSpace, TubeGeometry, Vector3,
  WebGLRenderer,
} from "three";
import { LED_COLS, LED_ROWS, LED_HERO, LED_MESSAGES, ledPixels } from "./ledFont.js";

// Proportions (metres, roughly): about 1.2 long, low, deeper at the base than at the top.
const L = 1.2;
const T = 0.006; // MDF thickness
const H = 0.15; // to the top of the end panels
const BASE = 0.026; // base strip under the front and back
const ZB = -0.065; // back face
const ZF = 0.065; // front, at the base
const ZFT = 0.03; // front, at the top: the slope
const FLOOR = 0.016; // top of the bottom plate, where the parts sit
const SLOPE_LEN = Math.hypot(ZF - ZFT, H - BASE);
const SLOPE_ANGLE = -Math.atan2(ZF - ZFT, H - BASE);
const PANEL_W = 0.3;
const PANEL_H = 0.075;
const PANEL_Y = 0.048; // panel centre, up the slope from the hinge

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const lerp = (a, b, t) => a + (b - a) * t;

function mdfTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d");
  g.fillStyle = "#c9a27c";
  g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 2600; i++) {
    const v = Math.random();
    g.fillStyle = v < 0.5 ? "rgba(120,84,52,0.10)" : "rgba(255,236,210,0.10)";
    g.fillRect(Math.random() * 128, Math.random() * 128, 1 + Math.random() * 2, 1);
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping;
  t.repeat.set(5, 1);
  return t;
}

function glowTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d");
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, "rgba(255,255,255,0.9)");
  r.addColorStop(0.45, "rgba(255,255,255,0.25)");
  r.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = r;
  g.fillRect(0, 0, 128, 128);
  return new CanvasTexture(c);
}

function shadowTexture() {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 64;
  const g = c.getContext("2d");
  const r = g.createRadialGradient(128, 32, 4, 128, 32, 128);
  r.addColorStop(0, "rgba(0,0,0,0.55)");
  r.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = r;
  g.fillRect(0, 0, 256, 64);
  return new CanvasTexture(c);
}

// Draws the LED grid for one look into the shared canvas.
const DOT = 16;
function drawLed(canvas, look, hex) {
  const g = canvas.getContext("2d");
  const lit = ledPixels(look.text);
  const col = new Color(hex);
  const core = col.clone().lerp(new Color("#ffffff"), 0.45);
  g.fillStyle = "#060606";
  g.fillRect(0, 0, canvas.width, canvas.height);
  for (let y = 0; y < LED_ROWS; y++) {
    for (let x = 0; x < LED_COLS; x++) {
      const cx = x * DOT + DOT / 2;
      const cy = y * DOT + DOT / 2;
      if (lit[y * LED_COLS + x]) {
        g.fillStyle = `#${col.getHexString()}`;
        g.beginPath(); g.arc(cx, cy, 6, 0, Math.PI * 2); g.fill();
        g.fillStyle = `#${core.getHexString()}`;
        g.beginPath(); g.arc(cx, cy, 2.6, 0, Math.PI * 2); g.fill();
      } else {
        g.fillStyle = "#1c1c1c";
        g.beginPath(); g.arc(cx, cy, 4, 0, Math.PI * 2); g.fill();
      }
    }
  }
}

export function createCurbScene({ canvas, callouts, ledHex, onLed }) {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.setClearColor(0x000000, 0);

  const scene = new Scene();
  const camera = new PerspectiveCamera(30, 1, 0.01, 20);
  const disposables = [];
  const keep = (x) => { disposables.push(x); return x; };

  scene.add(new HemisphereLight(0xfff4e6, 0x2a2620, 1.5));
  const key = new DirectionalLight(0xffffff, 2.4);
  key.position.set(-1.2, 2.2, 2.4);
  scene.add(key);
  const rim = new DirectionalLight(0xc8d8ff, 1.1);
  rim.position.set(1.5, 1.2, -2);
  scene.add(rim);

  // Materials
  const mdfMap = keep(mdfTexture());
  const mdf = keep(new MeshStandardMaterial({ map: mdfMap, roughness: 0.88, metalness: 0 }));
  const burnt = keep(new MeshStandardMaterial({ color: 0x2c1e13, roughness: 0.95 }));
  const slotMat = keep(new MeshBasicMaterial({ color: 0x120c07 }));
  const black = keep(new MeshStandardMaterial({ color: 0x0d0d0e, roughness: 0.35, metalness: 0.1 }));
  const matte = keep(new MeshStandardMaterial({ color: 0x1b1b1d, roughness: 0.7 }));
  const metal = keep(new MeshStandardMaterial({ color: 0xbdb6a6, roughness: 0.35, metalness: 0.8 }));
  const pcbWhite = keep(new MeshStandardMaterial({ color: 0xe6e3dc, roughness: 0.55 }));
  const pcbBlue = keep(new MeshStandardMaterial({ color: 0x2456a6, roughness: 0.5 }));
  const red = keep(new MeshStandardMaterial({ color: 0xc0342b, roughness: 0.5 }));
  const wire = (hex) => keep(new MeshStandardMaterial({ color: hex, roughness: 0.55 }));

  // A laser-cut plate: MDF on its two broad faces, dark burnt edges on the rest.
  const plate = (w, h, d) => {
    const geo = keep(new BoxGeometry(w, h, d));
    const thin = Math.min(w, h, d);
    const axis = thin === w ? 0 : thin === h ? 1 : 2;
    const mats = [0, 0, 1, 1, 2, 2].map((a) => (a === axis ? mdf : burnt));
    return new Mesh(geo, mats);
  };
  const unitBox = keep(new BoxGeometry(1, 1, 1));
  // Laser-cut slots and finger-joint marks: many small dark boxes in one draw call.
  const dashes = (list) => {
    const m = new InstancedMesh(unitBox, slotMat, list.length);
    const mat = new Matrix4();
    const q = new Quaternion();
    list.forEach(([x, y, z, sx, sy, sz], i) => m.setMatrixAt(i, mat.compose(new Vector3(x, y, z), q, new Vector3(sx, sy, sz))));
    return m;
  };

  const curb = new Group();
  scene.add(curb);
  const body = new Group();
  curb.add(body);

  // Soft shadow on the floor.
  const shadowMap = keep(shadowTexture());
  const shadow = new Mesh(keep(new PlaneGeometry(1.7, 0.42)), keep(new MeshBasicMaterial({ map: shadowMap, transparent: true, depthWrite: false })));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.0005;
  curb.add(shadow);

  // End panels: the sloped profile, with the feet cut into the bottom edge.
  const endShape = new Shape();
  endShape.moveTo(ZB, 0);
  endShape.lineTo(ZB + 0.025, 0);
  endShape.lineTo(ZB + 0.031, 0.01);
  endShape.lineTo(ZF - 0.031, 0.01);
  endShape.lineTo(ZF - 0.025, 0);
  endShape.lineTo(ZF, 0);
  endShape.lineTo(ZF, BASE);
  endShape.lineTo(ZFT, H);
  endShape.lineTo(ZB, H);
  endShape.closePath();
  const endGeo = keep(new ExtrudeGeometry(endShape, { depth: T, bevelEnabled: false }));
  endGeo.rotateY(-Math.PI / 2); // shape x → world z, extrusion → −x
  const endL = new Mesh(endGeo, [mdf, burnt]);
  endL.position.x = -L / 2 + T;
  const endR = new Mesh(endGeo, [mdf, burnt]);
  endR.position.x = L / 2;
  body.add(endL, endR);

  // Base strips under the front and back, raised between the feet at each end.
  const stripShape = new Shape();
  const half = L / 2 - T;
  stripShape.moveTo(-half, 0);
  stripShape.lineTo(-half + 0.045, 0);
  stripShape.lineTo(-half + 0.05, 0.004);
  stripShape.lineTo(half - 0.05, 0.004);
  stripShape.lineTo(half - 0.045, 0);
  stripShape.lineTo(half, 0);
  stripShape.lineTo(half, BASE);
  stripShape.lineTo(-half, BASE);
  stripShape.closePath();
  const stripGeo = keep(new ExtrudeGeometry(stripShape, { depth: T, bevelEnabled: false }));
  const frontStrip = new Mesh(stripGeo, [mdf, burnt]);
  frontStrip.position.z = ZF - T;
  const backStrip = new Mesh(stripGeo, [mdf, burnt]);
  backStrip.position.z = ZB;
  body.add(frontStrip, backStrip);

  const back = plate(L - 2 * T, H - BASE, T);
  back.position.set(0, BASE + (H - BASE) / 2, ZB + T / 2);
  const bottom = plate(L - 2 * T, T, ZF - ZB - 2 * T);
  bottom.position.set(0, FLOOR - T / 2, (ZF + ZB) / 2);
  body.add(back, bottom);

  // Slots and joints on the fixed parts.
  const fixedDashes = [];
  for (let i = 0; i < 21; i++) {
    const x = -0.54 + i * 0.054;
    fixedDashes.push([x, BASE * 0.52, ZF + 0.0006, 0.03, 0.0045, 0.0012]);
    fixedDashes.push([x, BASE * 0.52, ZB - 0.0006, 0.03, 0.0045, 0.0012]);
  }
  fixedDashes.push([0, BASE, ZB - 0.0006, L - 2 * T, 0.0012, 0.0012]);
  for (const sx of [-1, 1]) {
    const x = sx * (L / 2 + 0.0006);
    const z = (y) => ZF - (ZF - ZFT) * ((y - BASE) / (H - BASE)) - 0.007;
    fixedDashes.push(
      [x, 0.018, -0.03, 0.0012, 0.004, 0.028], [x, 0.018, 0.03, 0.0012, 0.004, 0.028],
      [x, 0.05, ZB + 0.008, 0.0012, 0.018, 0.004], [x, 0.115, ZB + 0.008, 0.0012, 0.018, 0.004],
      [x, 0.065, z(0.065), 0.0012, 0.016, 0.004], [x, 0.12, z(0.12), 0.0012, 0.016, 0.004],
    );
    for (let y = BASE + 0.01; y < H - 0.01; y += 0.03) fixedDashes.push([sx * (L / 2 - T - 0.002), y, ZB - 0.0006, 0.0014, 0.014, 0.0012]);
  }
  body.add(dashes(fixedDashes));

  // Lid: hinged at the back edge for the exploded view.
  const lidDepth = ZFT - ZB + 0.008;
  const lid = new Group();
  lid.position.set(0, H, ZB - 0.002);
  const lidPlate = plate(L + 0.004, T, lidDepth);
  lidPlate.position.set(0, T / 2, lidDepth / 2);
  lid.add(lidPlate);
  const lidDashes = [];
  for (let x = -0.56; x <= 0.56; x += 0.075) {
    lidDashes.push([x, T + 0.0006, 0.0016, 0.035, 0.0012, 0.0016]);
    lidDashes.push([x + 0.037, T + 0.0006, lidDepth - 0.0016, 0.035, 0.0012, 0.0016]);
  }
  lid.add(dashes(lidDashes));
  body.add(lid);

  // Front panel on a hinge along its bottom edge: LED panels and the sensor lens.
  const front = new Group();
  front.position.set(0, BASE, ZF);
  front.rotation.x = SLOPE_ANGLE;
  const frontPlate = plate(L - 2 * T, SLOPE_LEN, T);
  frontPlate.position.set(0, SLOPE_LEN / 2, -T / 2);
  front.add(frontPlate);
  front.add(dashes([[0, 0.0007, 0.0006, L - 2 * T, 0.0012, 0.0012]]));

  const ledCanvas = document.createElement("canvas");
  ledCanvas.width = LED_COLS * DOT;
  ledCanvas.height = LED_ROWS * DOT;
  const ledTex = [0, 1].map((i) => {
    const t = keep(new CanvasTexture(ledCanvas));
    t.colorSpace = SRGBColorSpace;
    t.repeat.set(0.5, 1);
    t.offset.set(i * 0.5, 0);
    return t;
  });
  const glowMap = keep(glowTexture());
  const glowMat = keep(new MeshBasicMaterial({ map: glowMap, color: 0xffffff, transparent: true, opacity: 0.55, blending: AdditiveBlending, depthWrite: false, toneMapped: false }));
  const frameGeo = keep(new BoxGeometry(PANEL_W + 0.008, PANEL_H + 0.008, 0.004));
  const panelGeo = keep(new PlaneGeometry(PANEL_W, PANEL_H));
  const glowGeo = keep(new PlaneGeometry(PANEL_W * 1.5, PANEL_H * 2.4));
  const panels = [];
  [-1, 1].forEach((side, i) => {
    const x = side * (PANEL_W / 2 + 0.0042); // frames meet: one dark seam between the panels
    const frame = new Mesh(frameGeo, black);
    frame.position.set(x, PANEL_Y, 0.002);
    const leds = new Mesh(panelGeo, keep(new MeshBasicMaterial({ map: ledTex[i], toneMapped: false })));
    leds.position.set(x, PANEL_Y, 0.0042);
    const glow = new Mesh(glowGeo, glowMat);
    glow.position.set(x, PANEL_Y, 0.006);
    front.add(frame, leds, glow);
    panels.push(leds);
  });
  const lensY = PANEL_Y + PANEL_H / 2 + 0.024;
  const lens = new Mesh(keep(new CylinderGeometry(0.0115, 0.0115, 0.008, 32)), black);
  lens.rotation.x = Math.PI / 2;
  lens.position.set(0, lensY, 0.002);
  const lensFace = new Mesh(keep(new CylinderGeometry(0.008, 0.008, 0.0012, 32)), matte);
  lensFace.rotation.x = Math.PI / 2;
  lensFace.position.set(0, lensY, 0.0065);
  front.add(lens, lensFace);
  const ledLight = new PointLight(0xffffff, 0.03, 0.6, 2);
  ledLight.position.set(0, PANEL_Y, 0.09);
  front.add(ledLight);
  body.add(front);

  // Inside: battery at one end, the LoRa board on four standoffs, a power/wiring board, cables.
  const inside = new Group();
  body.add(inside);
  const battery = new Mesh(keep(new BoxGeometry(0.075, 0.03, 0.045)), matte);
  battery.position.set(-0.5, FLOOR + 0.015, 0);
  const plug = new Mesh(keep(new BoxGeometry(0.012, 0.008, 0.01)), red);
  plug.position.set(-0.454, FLOOR + 0.008, 0.012);
  inside.add(battery, plug);

  const lora = new Group();
  lora.position.set(-0.08, FLOOR, 0.006);
  const basePlate = new Mesh(keep(new BoxGeometry(0.085, 0.004, 0.06)), black);
  basePlate.position.y = 0.002;
  lora.add(basePlate);
  const standoffGeo = keep(new CylinderGeometry(0.0025, 0.0025, 0.014, 12));
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const s = new Mesh(standoffGeo, metal);
    s.position.set(sx * 0.034, 0.004 + 0.007, sz * 0.022);
    lora.add(s);
  }
  const loraBoard = new Mesh(keep(new BoxGeometry(0.075, 0.0018, 0.05)), pcbWhite);
  loraBoard.position.y = 0.004 + 0.014 + 0.0009;
  lora.add(loraBoard);
  const headerGeo = keep(new BoxGeometry(0.06, 0.004, 0.003));
  for (const sz of [-1, 1]) {
    const h = new Mesh(headerGeo, matte);
    h.position.set(0, loraBoard.position.y + 0.0029, sz * 0.021);
    lora.add(h);
  }
  inside.add(lora);

  const power = new Mesh(keep(new BoxGeometry(0.045, 0.0018, 0.03)), pcbBlue);
  power.position.set(-0.2, FLOOR + 0.004, 0.012);
  const powerPost = new Mesh(keep(new BoxGeometry(0.04, 0.003, 0.025)), matte);
  powerPost.position.set(-0.2, FLOOR + 0.0015, 0.012);
  inside.add(power, powerPost);

  const tube = (points, hex, r = 0.0016) => {
    const curve = new CatmullRomCurve3(points.map(([x, y, z]) => new Vector3(x, y, z)));
    return new Mesh(keep(new TubeGeometry(curve, Math.max(24, points.length * 10), r, 6, false)), wire(hex));
  };
  const F = FLOOR + 0.002;
  inside.add(
    tube([[-0.454, F + 0.006, 0.014], [-0.4, F, 0.03], [-0.3, F, 0.026], [-0.222, F + 0.003, 0.014]], 0xc0342b),
    tube([[-0.454, F + 0.006, 0.008], [-0.39, F, 0.022], [-0.3, F, 0.018], [-0.222, F + 0.003, 0.008]], 0x151515),
    tube([[-0.178, F + 0.003, 0.016], [-0.15, F, 0.04], [-0.12, F + 0.004, 0.036], [-0.1, F + 0.02, 0.026]], 0xd8d6cf),
    tube([[-0.178, F + 0.003, 0.01], [-0.15, F, 0.046], [-0.115, F + 0.004, 0.042], [-0.095, F + 0.02, 0.028]], 0x2e9a57),
    tube([[-0.178, F + 0.003, 0.004], [-0.145, F, 0.052], [-0.11, F + 0.004, 0.048], [-0.09, F + 0.02, 0.03]], 0xc0342b),
  );
  const loop1 = [];
  for (let i = 0; i <= 34; i++) {
    loop1.push([-0.04 + i * 0.012, F + 0.002 + 0.006 * Math.abs(Math.sin(i * 0.5)), 0.03 * Math.sin(i * 0.85) + 0.004 * Math.cos(i * 2.1)]);
  }
  inside.add(tube(loop1, 0x151515, 0.0019));
  const loop2 = [];
  for (let i = 0; i <= 26; i++) {
    loop2.push([0.06 + i * 0.012, F + 0.004 + 0.005 * Math.abs(Math.cos(i * 0.6)), -0.024 + 0.022 * Math.cos(i * 0.95)]);
  }
  inside.add(tube(loop2, 0x151515, 0.0019));
  inside.add(tube([[0.44, F, -0.01], [0.48, F + 0.002, -0.004], [0.52, F, -0.012]], 0x151515, 0.0016));
  const wireAnchor = new Vector3(0.21, F + 0.006, 0.02);

  // What the callouts point at (local points on each part).
  const anchors = {
    led: { obj: panels[0], at: new Vector3(0, 0, 0) },
    sensor: { obj: lens, at: new Vector3(0, 0, 0) },
    lora: { obj: loraBoard, at: new Vector3(0, 0.002, 0) },
    battery: { obj: battery, at: new Vector3(0, 0.015, 0) },
    wiring: { obj: inside, at: wireAnchor },
  };
  const calloutEls = {};
  if (callouts) callouts.querySelectorAll("[data-part]").forEach((el) => { calloutEls[el.dataset.part] = el; });

  // LED look: which message is showing, and its colour.
  let ledKey = "";
  const setLed = (look) => {
    const k = `${look.color}|${look.text}`;
    if (k === ledKey) return;
    ledKey = k;
    const hex = ledHex[look.color];
    drawLed(ledCanvas, look, hex);
    ledTex.forEach((t) => { t.needsUpdate = true; });
    glowMat.color.set(hex);
    ledLight.color.set(hex);
    onLed?.(look);
  };
  setLed(LED_HERO);

  // Camera stops for the four scroll positions: hero, the curb, inside, side profile.
  //   az: around the curb (0 = straight at the front)  el: height  fill: share of the space used
  const STOPS = [
    { az: 0.55, el: 0.3, fill: 0.88 },
    { az: 0.0, el: 0.08, fill: 0.94 },
    { az: 0.26, el: 0.8, fill: 0.94 },
    { az: Math.PI / 2 - 0.42, el: 0.1, fill: 0.62 },
  ];

  let width = 1;
  let height = 1;
  let wide = true;
  let progress = 0;
  let running = false;
  let raf = 0;
  const start0 = performance.now();

  const v = new Vector3();
  const right = new Vector3();
  const up = new Vector3();
  const dir = new Vector3();
  const corners = [...Array(8)].map(() => new Vector3());
  const yAxis = new Vector3(0, 1, 0);

  function resize(w, h) {
    width = Math.max(1, w);
    height = Math.max(1, h);
    wide = width >= 900;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    // Wide: the copy sits on the left, so the model's centre moves right.
    // Narrow: the copy sits at the bottom, so the model moves up.
    if (wide) camera.setViewOffset(width, height, -width * 0.2, 0, width, height);
    else camera.setViewOffset(width, height, 0, height * 0.2, width, height);
    camera.updateProjectionMatrix();
    if (!running) render(performance.now());
  }

  function render(now) {
    const t = (now - start0) / 1000;
    const s = Math.min(3, Math.max(0, progress));
    const i = Math.min(2, Math.floor(s));
    const f = smooth(0.12, 0.88, s - i);
    const a = STOPS[i];
    const b = STOPS[i + 1];
    const az = lerp(a.az, b.az, f);
    const el = lerp(a.el, b.el, f);
    const fill = lerp(a.fill, b.fill, f);

    // Hero: a slow swing that settles as the page scrolls on.
    curb.rotation.y = (1 - smooth(0, 0.6, s)) * Math.sin(t * 0.32) * 0.55;

    // Inside: the lid lifts, the front slides out and down and tips back so its LEDs
    // still face the camera, and the parts rise a little.
    const e = smooth(1.3, 1.85, s) * (1 - smooth(2.3, 2.85, s));
    lid.position.y = H + 0.13 * e;
    lid.rotation.x = -0.38 * e;
    front.rotation.x = SLOPE_ANGLE - 0.5 * e;
    front.position.set(0, BASE - 0.024 * e, ZF + 0.2 * e);
    inside.position.y = 0.01 * e;

    // The curb: cycle through the five colours; otherwise show the hero's look.
    const cycling = s > 0.55 && s < 1.6;
    setLed(cycling ? LED_MESSAGES[Math.floor(t / 1.6) % LED_MESSAGES.length] : LED_HERO);
    glowMat.opacity = 0.45 + 0.1 * Math.sin(t * 2.2);

    // Fit the (rotated, possibly opened) curb into the space the copy leaves free.
    const yMax = 0.165 + 0.15 * e;
    const zMax = 0.07 + 0.22 * e;
    const target = new Vector3(0, yMax / 2, (zMax - 0.07) / 2);
    let k = 0;
    for (const x of [-L / 2, L / 2]) for (const y of [0, yMax]) for (const z of [-0.07, zMax]) corners[k++].set(x, y, z).applyAxisAngle(yAxis, curb.rotation.y).sub(target);
    dir.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
    right.crossVectors(yAxis, dir).normalize();
    up.crossVectors(dir, right).normalize();
    const tanV = Math.tan((camera.fov * Math.PI) / 360);
    const tanH = tanV * camera.aspect;
    const mx = (wide ? 0.58 : 0.94) * fill;
    const my = (wide ? 0.8 : 0.46) * fill;
    let d = 0.2;
    for (const c of corners) {
      const depth = c.dot(dir);
      d = Math.max(d, depth + Math.abs(c.dot(right)) / (tanH * mx), depth + Math.abs(c.dot(up)) / (tanV * my));
    }
    camera.position.copy(target).addScaledVector(dir, d);
    camera.lookAt(target);
    camera.updateMatrixWorld();

    renderer.render(scene, camera);

    // Callouts follow their parts while the curb is open.
    const show = e > 0.8;
    for (const [part, { obj, at }] of Object.entries(anchors)) {
      const el2 = calloutEls[part];
      if (!el2) continue;
      v.copy(at);
      obj.localToWorld(v);
      v.project(camera);
      const visible = show && v.z < 1;
      el2.style.opacity = visible ? "1" : "0";
      if (visible) el2.style.transform = `translate3d(${((v.x + 1) / 2) * width}px, ${((1 - v.y) / 2) * height}px, 0)`;
    }
  }

  function loop(now) {
    if (!running) return;
    render(now);
    raf = requestAnimationFrame(loop);
  }

  return {
    setProgress(s) {
      progress = s;
      if (!running) render(performance.now());
    },
    resize,
    start() {
      if (running) return;
      running = true;
      raf = requestAnimationFrame(loop);
    },
    stop() {
      running = false;
      cancelAnimationFrame(raf);
    },
    dispose() {
      running = false;
      cancelAnimationFrame(raf);
      disposables.forEach((x) => x.dispose?.());
      renderer.dispose();
    },
  };
}
