import { useEffect, useRef, useState } from "react";
import { LED_HEX } from "../theme";
import { LED_HERO, LED_MESSAGES } from "./ledFont";

// The landing page's opening: the 3D curb stays pinned while four chapters scroll past
// (hero, the curb, inside, side profile). Three.js is fetched with import() only here,
// and only when WebGL works and the visitor hasn't asked for reduced motion; otherwise
// the stage shows a static SVG of the curb.

const PARTS = [
  { id: "led", label: "LED panel", dx: -70, dy: 52 },
  { id: "sensor", label: "Ultrasonic sensor", dx: 46, dy: 58 },
  { id: "lora", label: "LoRa board", dx: 10, dy: -58 },
  { id: "battery", label: "Battery", dx: 16, dy: -52 },
  { id: "wiring", label: "Wiring", dx: 30, dy: -56 },
];

const COLOR_WORD = { red: "Red", blue: "Blue", green: "Green", gold: "Gold", white: "White" };

function webglWorks() {
  try {
    const c = document.createElement("canvas");
    return !!(window.WebGLRenderingContext && (c.getContext("webgl2") || c.getContext("webgl")));
  } catch {
    return false;
  }
}

const prefersReducedMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

// A plain drawing of the curb: front and side. Shown before the 3D model loads and
// instead of it without WebGL or with reduced motion.
export function CurbDrawing() {
  const dots = [];
  for (let x = 0; x < 64; x++) {
    for (let y = 0; y < 8; y++) dots.push([x, y]);
  }
  return (
    <svg className="ld-draw" viewBox="0 0 640 300" aria-hidden="true" focusable="false">
      <defs>
        <pattern id="ld-led-dots" width="5" height="5" patternUnits="userSpaceOnUse">
          <circle cx="2.5" cy="2.5" r="1.2" fill="#262626" />
        </pattern>
      </defs>
      {/* Front */}
      <rect x="18" y="36" width="604" height="10" rx="1" fill="#c9a27c" stroke="#2c1e13" strokeWidth="1.5" />
      <rect x="22" y="46" width="596" height="78" fill="#c9a27c" stroke="#2c1e13" strokeWidth="1.5" />
      <path d="M22 124 H618 V142 H596 L593 138 H47 L44 142 H22 Z" fill="#c49d77" stroke="#2c1e13" strokeWidth="1.5" />
      {Array.from({ length: 20 }, (_, i) => <rect key={i} x={40 + i * 28.5} y="131" width="15" height="3" fill="#120c07" />)}
      {[0, 1].map((p) => (
        <g key={p}>
          <rect x={p ? 323 : 157} y="72" width="160" height="40" fill="#060606" stroke="#000" strokeWidth="2" />
          <rect x={p ? 323 : 157} y="72" width="160" height="40" fill="url(#ld-led-dots)" />
        </g>
      ))}
      <text x="320" y="101" textAnchor="middle" fill={LED_HEX.green} fontFamily="'IBM Plex Mono', monospace" fontWeight="700" fontSize="26" letterSpacing="6">{LED_HERO.text}</text>
      <circle cx="320" cy="59" r="7" fill="#0d0d0e" />
      <circle cx="320" cy="59" r="4.5" fill="#1d1d1f" />
      {/* Side profile */}
      <g transform="translate(250 168)">
        <path d="M0 116 H22 L27 108 H83 L88 116 H110 V94 L80 0 H0 Z" fill="#c9a27c" stroke="#2c1e13" strokeWidth="1.5" />
        <rect x="-3" y="-6" width="90" height="6" fill="#c9a27c" stroke="#2c1e13" strokeWidth="1.5" />
        <rect x="20" y="100" width="22" height="3" fill="#120c07" />
        <rect x="66" y="100" width="22" height="3" fill="#120c07" />
        <rect x="6" y="30" width="3" height="14" fill="#120c07" />
        <rect x="6" y="70" width="3" height="14" fill="#120c07" />
      </g>
    </svg>
  );
}

export default function CurbStory({ children }) {
  const storyRef = useRef(null);
  const stageRef = useRef(null);
  const canvasRef = useRef(null);
  const calloutsRef = useRef(null);
  const sceneRef = useRef(null);
  const [mode, setMode] = useState("static"); // "static" | "3d"
  const [led, setLed] = useState(LED_HERO);

  useEffect(() => {
    if (prefersReducedMotion() || !webglWorks()) return undefined;
    let cancelled = false;
    let scene = null;
    let io = null;
    let ro = null;
    let onScroll = null;
    let onVisibility = null;

    import("./curbScene.js").then(({ createCurbScene }) => {
      if (cancelled || !canvasRef.current) return;
      try {
        scene = createCurbScene({ canvas: canvasRef.current, callouts: calloutsRef.current, ledHex: LED_HEX, onLed: setLed });
      } catch {
        return; // WebGL refused after all: keep the drawing.
      }
      sceneRef.current = scene;
      const story = storyRef.current;
      const stage = stageRef.current;

      // Scroll position → 0 (hero) … 3 (side profile): chapter i is centered at i.
      const progress = () => {
        const chapters = story.querySelectorAll(".ld-ch");
        const mid = -story.getBoundingClientRect().top + window.innerHeight / 2;
        let s = 0;
        chapters.forEach((ch, i) => {
          const top = ch.offsetTop;
          const h = ch.offsetHeight || 1;
          if (mid >= top) s = i - 0.5 + (mid - top) / h;
        });
        scene.setProgress(Math.min(3, Math.max(0, s)));
      };
      onScroll = () => progress();
      window.addEventListener("scroll", onScroll, { passive: true });

      ro = new ResizeObserver(() => {
        scene.resize(stage.clientWidth, stage.clientHeight);
        progress();
      });
      ro.observe(stage);
      scene.resize(stage.clientWidth, stage.clientHeight);
      progress();

      // Render only while the story is on screen and the tab is visible.
      let onScreen = false;
      const sync = () => (onScreen && !document.hidden ? scene.start() : scene.stop());
      io = new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; sync(); });
      io.observe(story);
      onVisibility = sync;
      document.addEventListener("visibilitychange", onVisibility);
      setMode("3d");
    }).catch(() => { /* chunk failed to load: keep the drawing */ });

    return () => {
      cancelled = true;
      if (onScroll) window.removeEventListener("scroll", onScroll);
      if (onVisibility) document.removeEventListener("visibilitychange", onVisibility);
      io?.disconnect();
      ro?.disconnect();
      scene?.dispose();
      sceneRef.current = null;
    };
  }, []);

  return (
    <div ref={storyRef} className={`ld-story is-${mode}`}>
      <div
        ref={stageRef}
        className="ld-stage"
        role="img"
        aria-label="Illustrative model of the curb: a long, low MDF case with a sloped front, two LED panels showing OPEN, and an ultrasonic sensor lens above the gap between them."
      >
        <div className="ld-stage-glow" aria-hidden="true" />
        <div className="ld-draw-wrap" aria-hidden="true"><CurbDrawing /></div>
        <canvas ref={canvasRef} className="ld-canvas" aria-hidden="true" />
        <div ref={calloutsRef} className="ld-callouts" aria-hidden="true">
          {PARTS.map((p) => (
            <span key={p.id} data-part={p.id} className="ld-callout" style={{ "--dx": `${p.dx}px`, "--dy": `${p.dy}px`, "--len": `${Math.hypot(p.dx, p.dy)}px`, "--ang": `${Math.atan2(p.dy, p.dx)}rad` }}>
              <span className="ld-callout-dot" />
              <span className="ld-callout-line" />
              <span className="ld-callout-label">{p.label}</span>
            </span>
          ))}
        </div>
        <p className="ld-model-note">Illustrative model, not to scale.</p>
      </div>
      <div className="ld-chapters">{typeof children === "function" ? children({ led, mode, colors: LED_MESSAGES, colorWord: COLOR_WORD }) : children}</div>
    </div>
  );
}
