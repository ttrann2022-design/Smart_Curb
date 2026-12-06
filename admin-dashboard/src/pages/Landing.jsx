import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { onAuthStateChanged } from "firebase/auth";
import { auth } from "../firebase";
import { useDataMode } from "../dataMode";
import { LEAD_LIMITS, createLead, leadErrors } from "../leads";
import { FACILITIES } from "../site";
import { DEFAULT_ALERTS, STALL_WORD, statusKey } from "../units";
import { LED_HEX } from "../theme";
import { CURB_TO_RECEIVER_BENCHMARK } from "../analytics/latencyBenchmarks";
import { Button, Input, Notice, Select } from "../components/ui";
import logo from "../assets/smartcurb-logo.jpg";
import Icon from "../components/Icon";
import LotPlan, { StallMark } from "../components/LotPlan";
import CurbStory from "../landing/CurbStory";
import { APP_DOWNLOAD_URL } from "../landing/appLink";
// Built at build time from APP_DOWNLOAD_URL (scripts/app-qr.mjs): { size, path, dark, light }.
import appQr from "virtual:app-qr";

// Public page for signed-out visitors at "/". Signed-in staff go straight to the Overview.
// Honest by design: Smart Wheel Stop is a student prototype, so there are no customers,
// prices, battery life or accuracy claims here, and every number says where it comes from.
// Always dark (Lime), whatever theme this browser last used in the dashboard.

function Brand() {
  return (
    <Link to="/" className="ld-brand" aria-label="Smart Wheel Stop home">
      <img src={logo} alt="" width={34} height={34} />
      <span>Smart Wheel Stop</span>
    </Link>
  );
}

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Fades sections in as they scroll into view. Nothing is hidden without JavaScript,
// without IntersectionObserver, or with reduced motion (the CSS only hides under .ld-reveal-on).
function useReveal(rootRef) {
  useEffect(() => {
    const root = rootRef.current;
    if (!root || reducedMotion() || typeof IntersectionObserver === "undefined") return undefined;
    root.classList.add("ld-reveal-on");
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (e.isIntersecting) { e.target.classList.add("is-in"); io.unobserve(e.target); }
      });
    }, { rootMargin: "0px 0px -10% 0px", threshold: 0.12 });
    root.querySelectorAll("[data-reveal]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [rootRef]);
}

// The pinned 3D curb and the four chapters that scroll past it.
function Story() {
  return (
    <CurbStory>
      {({ led, mode, colors, colorWord }) => (
        <>
          <section className="ld-ch ld-ch-hero" aria-labelledby="ld-hero-h">
            <div className="ld-wrap">
              <div className="ld-ch-copy">
                <p className="ld-kicker">Smart Wheel Stop · Student prototype</p>
                <h1 id="ld-hero-h" className="ld-display">Every parking space, on one screen</h1>
                <p className="ld-lede">A curb at each space senses whether a car is parked, shows it on its LED panel and reports it to the dashboard live.</p>
                <div className="ld-cta">
                  <a href="#quote" className="sws-btn sws-btn-primary sws-btn-lg">Request a quote</a>
                  <a href="#how" className="sws-btn sws-btn-secondary sws-btn-lg">See how it works</a>
                </div>
              </div>
            </div>
          </section>

          <section className="ld-ch ld-ch-curb" aria-labelledby="ld-curb-h">
            <div className="ld-wrap">
              <div className="ld-ch-copy">
                <p className="ld-kicker">The curb</p>
                <h2 id="ld-curb-h" className="ld-h2">Five colours. Your words.</h2>
                <p className="ld-lede">Set each curb&apos;s LED colour and up to 16 characters of panel text from the dashboard. The Receiver sends it to the curb over LoRa.</p>
                <ul className="ld-swatches" aria-label="The five LED colours">
                  {colors.map((m) => (
                    <li key={m.color} className={mode === "3d" && led.color === m.color ? "is-on" : undefined}>
                      <span className="ld-swatch" style={{ background: LED_HEX[m.color] }} aria-hidden="true" />
                      {colorWord[m.color]}
                    </li>
                  ))}
                </ul>
                <p className="ld-fine">An occupied curb turns its LED off; the look you set shows while the space is free.</p>
              </div>
            </div>
          </section>

          <section className="ld-ch ld-ch-inside" aria-labelledby="ld-inside-h">
            <div className="ld-wrap">
              <div className="ld-ch-copy">
                <p className="ld-kicker">Inside</p>
                <h2 id="ld-inside-h" className="ld-h2">Open it up</h2>
                <p className="ld-lede">An ultrasonic sensor sees the car, a LoRa board radios the change, and a battery runs it.</p>
                <ul className="ld-parts">
                  <li>LED panel</li>
                  <li>Ultrasonic sensor</li>
                  <li>LoRa board</li>
                  <li>Battery</li>
                  <li>Wiring</li>
                </ul>
              </div>
            </div>
          </section>

          <section className="ld-ch ld-ch-side" aria-labelledby="ld-side-h">
            <div className="ld-wrap">
              <div className="ld-ch-copy">
                <p className="ld-kicker">Profile</p>
                <h2 id="ld-side-h" className="ld-h2">Low, with a sloped front</h2>
                <p className="ld-lede">A laser-cut MDF case that sits at the head of a space, its front sloped back toward the lid.</p>
              </div>
            </div>
          </section>
        </>
      )}
    </CurbStory>
  );
}

const B = CURB_TO_RECEIVER_BENCHMARK;
const STATS = [
  { value: "915", unit: "MHz", label: "LoRa radio", note: "Each curb radios its changes to the Receiver." },
  { value: "5", unit: "colours", label: "LED colours", note: "Red, blue, green, gold and white." },
  { value: "16", unit: "characters", label: "Panel text", note: "Typed on the dashboard, shown on the curb." },
  { value: String(B.medianMs), unit: "ms", label: "Curb to Receiver, median", note: `A simulated benchmark of ${B.samples} events, not measured on the curbs.` },
];

function Numbers() {
  return (
    <section id="numbers" className="ld-sec" aria-labelledby="ld-num-h">
      <div className="ld-wrap">
        <div className="ld-head" data-reveal>
          <h2 id="ld-num-h" className="ld-h2">By the numbers</h2>
          <p className="ld-lede">Every figure comes from the app and its documentation, and each latency figure says how it was measured.</p>
        </div>
        <ul className="ld-stats">
          {STATS.map((s, i) => (
            <li key={s.label} className="ld-stat" data-reveal style={{ "--d": `${i * 70}ms` }}>
              <span className="ld-stat-v">{s.value}<span className="ld-stat-u">{s.unit}</span></span>
              <span className="ld-stat-k">{s.label}</span>
              <span className="ld-stat-n">{s.note}</span>
            </li>
          ))}
        </ul>
        <p className="ld-fine ld-stats-foot" data-reveal>
          Receiver to Firebase is measured live on the dashboard&apos;s Analytics page. Firebase to dashboard is usually too small to measure with a browser clock.
        </p>
      </div>
    </section>
  );
}

// Curb → LoRa → Receiver → Firebase → dashboard. A lime pulse travels each link in turn;
// with reduced motion the links are plain arrows.
const FLOW = [
  { icon: "units", title: "Curb", text: "Its ultrasonic sensor sees whether a car is parked." },
  { icon: "radio", title: "LoRa", text: "915 MHz radio: no cable to each space." },
  { icon: "inbox", title: "Receiver", text: "Gets the packets and writes them over Wi-Fi." },
  { icon: "cloud", title: "Firebase", text: "The Realtime Database every screen reads." },
  { icon: "overview", title: "Dashboard", text: "Shows every lot live, in a web browser." },
];

function HowItWorks() {
  return (
    <section id="how" className="ld-sec" aria-labelledby="ld-how-h">
      <div className="ld-wrap">
        <div className="ld-head" data-reveal>
          <h2 id="ld-how-h" className="ld-h2">From the curb to your screen</h2>
          <p className="ld-lede">A car pulls in, and the change travels five steps to the dashboard.</p>
        </div>
        <ol className="ld-flow" data-reveal>
          {FLOW.map((step, i) => (
            <li key={step.title} className="ld-flow-step" style={{ "--i": i }}>
              <span className="ld-flow-icon" aria-hidden="true"><Icon name={step.icon} size={26} strokeWidth={1.6} /></span>
              <h3 className="ld-flow-h">{step.title}</h3>
              <p className="ld-flow-p">{step.text}</p>
              {i < FLOW.length - 1 && (
                <span className="ld-flow-link" aria-hidden="true"><span className="ld-flow-pulse" /></span>
              )}
            </li>
          ))}
        </ol>
        <p className="ld-fine ld-flow-back" data-reveal>
          LED colour, text and brightness travel back the same way: dashboard, Firebase, Receiver, curb.
        </p>
      </div>
    </section>
  );
}

// A made-up lot that runs entirely in the browser: nothing is read from or written to the database.
const DEMO_TARGET = 0.6;
const DEMO_TICK_MS = 2200;

function buildDemoLot() {
  const now = Date.now();
  const units = [];
  for (let i = 0; i < 20; i++) {
    units.push([`D-${String(i + 1).padStart(2, "0")}`, {
      occupied: Math.random() < DEMO_TARGET, online: true, battery: 60 + Math.floor(Math.random() * 40), lastUpdated: now - Math.floor(Math.random() * 30 * 60000),
    }]);
  }
  units[6][1].online = false;
  units[13][1].battery = 12;
  return units;
}

function DemoLot() {
  const [units, setUnits] = useState(buildDemoLot);
  const [now, setNow] = useState(() => Date.now());
  // Starts paused for anyone who asked for reduced motion; anyone can pause it (WCAG 2.2.2).
  const [playing, setPlaying] = useState(() => !reducedMotion());
  const [selected, setSelected] = useState(null);

  useEffect(() => {
    if (!playing) return undefined;
    const t = setInterval(() => {
      const at = Date.now();
      setNow(at);
      setUnits((prev) => {
        const next = prev.map(([id, u]) => [id, u]);
        const flips = 1 + Math.floor(Math.random() * 2);
        for (let k = 0; k < flips; k++) {
          const i = Math.floor(Math.random() * next.length);
          const u = next[i][1];
          if (!u.online) continue;
          next[i] = [next[i][0], { ...u, occupied: !u.occupied, lastUpdated: at }];
        }
        return next;
      });
    }, DEMO_TICK_MS);
    return () => clearInterval(t);
  }, [playing]);

  const picked = selected && units.find(([id]) => id === selected);

  return (
    <div className="ld-demo" data-reveal>
      <span className="ld-demo-badge">Demo · simulated data</span>
      <LotPlan
        name="Demo lot"
        units={units}
        alerts={DEFAULT_ALERTS}
        now={now}
        selected={selected}
        onSelect={(id) => setSelected((cur) => (cur === id ? null : id))}
      />
      <div className="ld-demo-ctl">
        <ul className="ld-legend" aria-label="Legend">
          <li><StallMark status="open" swatch />{STALL_WORD.open}</li>
          <li><StallMark status="occupied" swatch />{STALL_WORD.occupied}</li>
          <li><StallMark status="offline" swatch />{STALL_WORD.offline}</li>
          <li><StallMark status="ring" low swatch />Low battery</li>
        </ul>
        <button type="button" className="sws-btn sws-btn-secondary sws-btn-sm" onClick={() => setPlaying((p) => !p)}>
          <Icon name={playing ? "pause" : "play"} size={14} />
          {playing ? "Pause demo" : "Play demo"}
        </button>
      </div>
      <p className="ld-demo-pick" aria-live="polite">
        {picked ? <><span className="sws-mono">{picked[0]}</span>: {STALL_WORD[statusKey(picked[1])].toLowerCase()}</> : "Select a space to inspect it."}
      </p>
    </div>
  );
}

// From docs/USER_GUIDE.md: only what the dashboard does today.
const FEATURES = [
  { icon: "overview", title: "Free spots", text: "The big number on the Overview is how many spots are free right now, with each lot drawn as a plan." },
  { icon: "sparkle", title: "LED control", text: "Pick a curb, choose one of five colours, type up to 16 characters and set brightness from 0 to 100%." },
  { icon: "clock", title: "Timed states", text: "Change what the LEDs show by time of day, like dimming them overnight or showing RESERVED in gold on weekdays." },
  { icon: "offline", title: "Offline alerts", text: "Curbs that are offline or low on battery are listed under Needs attention." },
];

function Dashboard() {
  return (
    <section id="dashboard" className="ld-sec" aria-labelledby="ld-dash-h">
      <div className="ld-wrap">
        <div className="ld-head" data-reveal>
          <h2 id="ld-dash-h" className="ld-h2">A dashboard built around the curbs</h2>
          <p className="ld-lede">Free spots, LED control, timed states and offline alerts, in a web browser.</p>
        </div>
        <div className="ld-dash">
          <DemoLot />
          <ul className="ld-feats">
            {FEATURES.map((f, i) => (
              <li key={f.title} className="ld-feat" data-reveal style={{ "--d": `${i * 70}ms` }}>
                <Icon name={f.icon} size={20} />
                <h3 className="ld-feat-h">{f.title}</h3>
                <p className="ld-feat-p">{f.text}</p>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

// The driver app: a QR code to scan from a phone, and the same link as text for anyone
// already on their phone. The code keeps its white quiet zone, dark modules on white.
function DriverApp() {
  return (
    <section id="app" className="ld-sec ld-app-sec" aria-labelledby="ld-app-h">
      <div className="ld-wrap ld-app" data-reveal>
        <div className="ld-qr">
          <svg
            viewBox={`0 0 ${appQr.size} ${appQr.size}`}
            role="img"
            aria-label="QR code for the Android driver app download"
            shapeRendering="crispEdges"
          >
            <rect width={appQr.size} height={appQr.size} fill={appQr.light} />
            <path d={appQr.path} fill={appQr.dark} />
          </svg>
        </div>
        <div className="ld-app-copy">
          <h2 id="ld-app-h" className="ld-h2">Get the driver app</h2>
          <p className="ld-lede">Android app (APK download)</p>
          <p className="ld-app-link">
            <a href={APP_DOWNLOAD_URL} className="sws-link" target="_blank" rel="noopener noreferrer">Download the latest APK from GitHub Releases</a>
          </p>
          <p className="ld-fine">Scan the code with your phone&apos;s camera, or open the link on the phone itself.</p>
        </div>
      </div>
    </section>
  );
}

const EMPTY_FORM ={ name: "", email: "", organization: "", facilityType: "", message: "", website: "" };
const FIELD_ORDER = ["name", "email", "organization", "facilityType", "message"];

// One labelled control with its hint and error wired up for screen readers.
function FormField({ id, label, optional, hint, error, children }) {
  const describedBy = [hint && `${id}-hint`, error && `${id}-err`].filter(Boolean).join(" ") || undefined;
  return (
    <div className="ld-field">
      <label htmlFor={id} className="sws-field-label">
        {label}{optional && <span className="ld-optional"> (optional)</span>}
      </label>
      {children({ id, "aria-invalid": error ? true : undefined, "aria-describedby": describedBy })}
      {hint && <span id={`${id}-hint`} className="sws-field-hint">{hint}</span>}
      {error && <span id={`${id}-err`} className="ld-err"><Icon name="alert" size={13} />{error}</span>}
    </div>
  );
}

function QuoteForm() {
  const mode = useDataMode();
  const [form, setForm] = useState(EMPTY_FORM);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  // { email, sim }: sim means nothing was saved or sent.
  const [sent, setSent] = useState(null);
  const formRef = useRef(null);
  const doneRef = useRef(null);

  const set = (key) => (e) => {
    setForm((f) => ({ ...f, [key]: e.target.value }));
    if (errors[key]) setErrors((errs) => { const next = { ...errs }; delete next[key]; return next; });
  };

  useEffect(() => { if (sent) doneRef.current?.focus(); }, [sent]);

  const submit = async (e) => {
    e.preventDefault();
    setFailed("");
    // Honeypot: people never see this field, so anything in it came from a bot.
    // Pretend it worked and write nothing.
    if (form.website) { setSent({ email: form.email.trim(), sim: false }); return; }
    const errs = leadErrors(form, FACILITIES.map((f) => f.id));
    setErrors(errs);
    const first = FIELD_ORDER.find((k) => errs[k]);
    if (first) { formRef.current?.querySelector(`#q-${first}`)?.focus(); return; }
    // Simulation (including the public demo site) never stores what a visitor types:
    // show the sent screen, say nothing was saved, and make no database write.
    if (mode === "sim") {
      setSent({ email: form.email.trim(), sim: true });
      setForm(EMPTY_FORM);
      return;
    }
    setBusy(true);
    try {
      await createLead(form);
      setSent({ email: form.email.trim(), sim: false });
      setForm(EMPTY_FORM);
    } catch (err) {
      setFailed(err.code === "PERMISSION_DENIED"
        ? "The request was turned away. Check the fields and try again."
        : "Couldn't send your request. Check your connection and try again.");
    }
    setBusy(false);
  };

  return (
    <section id="quote" className="ld-sec ld-quote" aria-labelledby="ld-quote-h">
      <div className="ld-wrap ld-quote-in">
        <div className="ld-sec-head">
          <span className="ld-sec-k">Request a quote</span>
          <h2 id="ld-quote-h" className="ld-sec-h">Tell us about your parking</h2>
          <p className="ld-sec-sub">
            Smart Wheel Stop is a student prototype, so there's no price list. Tell us what you're working with and the team will reply by email.
          </p>
        </div>

        <div className="ld-quote-card">
          {mode === "sim" && !sent && (
            <Notice tone="sim" title="Simulation">You can try this form, but nothing you enter is saved or sent.</Notice>
          )}
          {sent ? (
            <div ref={doneRef} tabIndex={-1} className="ld-done" role="status">
              <span className="ld-done-icon" aria-hidden="true"><Icon name="check" size={20} strokeWidth={2.4} /></span>
              <h3 className="ld-done-h">{sent.sim ? "Request sent (simulation)" : "Request sent"}</h3>
              {sent.sim ? (
                <Notice tone="sim" title="Nothing was saved or sent">
                  This is Simulation mode: your details weren&apos;t stored anywhere and no one will receive them.
                </Notice>
              ) : (
                <p className="ld-done-p">Thanks. We&apos;ll reply to {sent.email || "you"}.</p>
              )}
              <button type="button" className="sws-btn sws-btn-link" onClick={() => setSent(null)}>Send another request</button>
            </div>
          ) : (
            <form ref={formRef} onSubmit={submit} noValidate className="ld-form">
              <div className="ld-form-row">
                <FormField id="q-name" label="Name" error={errors.name}>
                  {(a) => <Input {...a} name="name" autoComplete="name" maxLength={LEAD_LIMITS.name} value={form.name} onChange={set("name")} />}
                </FormField>
                <FormField id="q-email" label="Email" error={errors.email}>
                  {(a) => <Input {...a} name="email" type="email" inputMode="email" autoComplete="email" spellCheck={false} maxLength={LEAD_LIMITS.email} value={form.email} onChange={set("email")} />}
                </FormField>
              </div>
              <div className="ld-form-row">
                <FormField id="q-organization" label="Organization" optional error={errors.organization}>
                  {(a) => <Input {...a} name="organization" autoComplete="organization" maxLength={LEAD_LIMITS.organization} value={form.organization} onChange={set("organization")} />}
                </FormField>
                <FormField id="q-facilityType" label="Facility type" error={errors.facilityType}>
                  {(a) => (
                    <Select {...a} name="facilityType" value={form.facilityType} onChange={set("facilityType")}>
                      <option value="" disabled>Choose one</option>
                      {FACILITIES.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
                    </Select>
                  )}
                </FormField>
              </div>
              <FormField id="q-message" label="Message" optional hint={`${form.message.length} of ${LEAD_LIMITS.message} characters. How many spaces, how many lots, anything else useful.`} error={errors.message}>
                {(a) => <textarea {...a} name="message" rows={5} maxLength={LEAD_LIMITS.message} className="sws-input ld-textarea" value={form.message} onChange={set("message")} />}
              </FormField>

              {/* Honeypot: hidden from people and screen readers, skipped by Tab. */}
              <div className="ld-hp" aria-hidden="true">
                <label htmlFor="q-website">Website</label>
                <input id="q-website" name="website" type="text" tabIndex={-1} autoComplete="off" value={form.website} onChange={set("website")} />
              </div>

              {failed && <Notice tone="busy" role="alert">{failed}</Notice>}
              <div className="ld-form-foot">
                <Button type="submit" variant="primary" size="lg" busy={busy} disabled={busy}>{busy ? "Sending…" : "Send request"}</Button>
                <span className="ld-form-note">We only use your details to reply to this request.</span>
              </div>
            </form>
          )}
        </div>
      </div>
    </section>
  );
}

function Landing() {
  const navigate = useNavigate();
  const rootRef = useRef(null);
  useReveal(rootRef);

  useEffect(() => onAuthStateChanged(auth, (user) => {
    if (user) navigate("/overview", { replace: true });
  }), [navigate]);

  // The shared index.html title says "Admin"; the public page is just the product.
  useEffect(() => {
    const previous = document.title;
    document.title = "Smart Wheel Stop";
    return () => { document.title = previous; };
  }, []);

  return (
    <div ref={rootRef} className="ld" data-theme="lime">
      <a href="#main" className="sws-skip">Skip to content</a>
      <header className="ld-top">
        <div className="ld-wrap ld-top-in">
          <Brand />
          <a href="#quote" className="sws-btn sws-btn-primary sws-btn-sm">Request a quote</a>
        </div>
      </header>

      <main id="main" tabIndex={-1}>
        <Story />
        <Numbers />
        <HowItWorks />
        <Dashboard />
        <DriverApp />
        <QuoteForm />
      </main>

      <footer className="ld-foot">
        <div className="ld-wrap ld-foot-in">
          <Brand />
          <p className="ld-foot-note">
            A student prototype from FAU Engineering Senior Design. Not a commercial product yet: no installations, customers or pricing.
          </p>
          <nav aria-label="Footer" className="ld-foot-nav">
            <a href="#quote" className="sws-link">Request a quote</a>
            <Link to="/sign" className="sws-link">Open lot sign</Link>
            <Link to="/login" className="sws-link">Staff sign in</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}

export default Landing;
