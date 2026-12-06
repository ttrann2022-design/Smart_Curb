// Refuses to let a deploy go ahead unless the folder holds the right kind of build
// and every site theme passes the WCAG contrast check (scripts/check-contrast.mjs).
//   node scripts/check-build.mjs dist real
//   node scripts/check-build.mjs dist-demo demo
//   node scripts/check-build.mjs dist-console console
// Runs automatically as a Firebase predeploy hook (see firebase.json, firebase.demo.json
// and firebase.console.json).
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { checkContrast, report } from "./check-contrast.mjs";
import { CONSOLE_MARKER } from "../src/console/constants.js";

const BUILD_CMD = { real: "npm run build", demo: "npm run build:demo", console: "npm run build:console" };

// Text that only the customer dashboard's own pages contain (Layout, Lots,
// Simulation, Landing). None of it may reach the console bundle.
const DASHBOARD_MARKERS = [
  "Open lot sign",
  "Smart Wheel Stop Assistant",
  "Pick a lot, then a curb to see its status",
  "Load fresh simulated data",
  "Tell us about your parking",
  "A dashboard built around the curbs",
  "Outside timed states, show",
];

// Text from the console's own pages (Requests, Customers, Deployments, Home, Import lots, Settings).
// None of it may reach a customer bundle; quote requests live only in the console.
const CONSOLE_PAGE_MARKERS = [
  "Convert to customer",
  "Lots without a customer",
  "Reload demo customers",
  "Assign a lot",
  "Capacity comes from the curbs that report into this lot",
  "Nothing is written until you press Import.",
  "Your console preferences, kept in this browser",
];

// Each Assistant's own answers (src/assistant/console/ and the dashboard's
// src/assistant/intents/). Only the shared engine (jokes, facts, sums) is in both.
const CONSOLE_ASSISTANT_MARKERS = [
  "Smart Wheel Stop Console Assistant",
  "Delete customer stays disabled while any lot points to the customer",
  "Still new after more than 2 days (oldest first):",
  "Platform admin = us, across all customers",
];
const DASHBOARD_ASSISTANT_MARKERS = [
  "Lot by lot, right now:",
  "Free spots in each lot",
  "the hardware Receiver reports them",
];

// Runs one of the scripts/test-*.mjs suites; a failure blocks the deploy.
function runTests(file, what, npmScript) {
  const run = spawnSync(process.execPath, ["--test", fileURLToPath(new URL(file, import.meta.url))], { encoding: "utf8" });
  if (run.status !== 0) {
    console.error(run.stdout.split("\n").filter((l) => /^\s*(✖|AssertionError)/.test(l)).slice(0, 12).join("\n"));
    fail(`${what} tests fail (npm run ${npmScript} shows why).`);
  }
}

const [dir, expected] = process.argv.slice(2);

function fail(msg) {
  console.error(`\n  DEPLOY BLOCKED: ${msg}\n`);
  process.exit(1);
}

if (!dir || !Object.keys(BUILD_CMD).includes(expected)) {
  fail("usage: node scripts/check-build.mjs <dir> real|demo|console");
}

let info;
try {
  info = JSON.parse(readFileSync(join(dir, "build-info.json"), "utf8"));
} catch {
  fail(`${dir}/ has no build-info.json. Run ${BUILD_CMD[expected]} first.`);
}

// Builds from before the console existed have no "app" field: they're the dashboard.
const isConsole = info.app === "console";
const isDemo = info.demo === true || info.dataRoot !== "";
if (expected !== "console" && isConsole) {
  fail(`${dir}/ holds a COMPANY CONSOLE build (built ${info.builtAt}). Run ${BUILD_CMD[expected]} first.`);
}
if (expected === "console" && !isConsole) {
  fail(`${dir}/ holds a customer dashboard build, not the console. Run npm run build:console first.`);
}
if (expected === "console" && isDemo) {
  fail(`${dir}/ is a console build with demo settings. The console switches Live/Simulation itself; build it with npm run build:console only.`);
}
if (expected === "real" && isDemo) {
  fail(`${dir}/ holds a DEMO build (built ${info.builtAt}). Run npm run build before deploying the real site.`);
}
if (expected === "demo" && !isDemo) {
  fail(`${dir}/ holds a REAL build, not a demo build. Run npm run build:demo first.`);
}

// Neither app may carry the other's code. Look inside every script the build emitted.
// The Schedules page's own styles: only customer builds may carry them.
const SCHEDULE_CSS_MARKER = ".tm-week";
// Three.js, for the public landing page's 3D curb (src/landing/curbScene.js). It must sit
// in its own chunk that only the landing page fetches: never in the script index.html
// loads for every dashboard page, and never in the console.
const THREE_MARKER = "isWebGLRenderer";
const styles = readdirSync(join(dir, "assets")).filter((f) => f.endsWith(".css")).map((f) => readFileSync(join(dir, "assets", f), "utf8")).join("\n");
const scripts = readdirSync(join(dir, "assets"))
  .filter((f) => f.endsWith(".js"))
  .map((f) => readFileSync(join(dir, "assets", f), "utf8"));
const bundle = scripts.join("\n");
if (!scripts.length) fail(`${dir}/assets has no scripts. Run ${BUILD_CMD[expected]} again.`);
if (expected === "console") {
  if (!bundle.includes(CONSOLE_MARKER)) fail(`${dir}/ doesn't contain the console marker "${CONSOLE_MARKER}".`);
  const leaked = DASHBOARD_MARKERS.filter((m) => bundle.includes(m));
  if (leaked.length) fail(`the console bundle contains customer dashboard code: ${leaked.map((m) => `"${m}"`).join(", ")}.`);
  const absent = CONSOLE_PAGE_MARKERS.filter((m) => !bundle.includes(m));
  if (absent.length) fail(`the console bundle is missing its own pages' text: ${absent.map((m) => `"${m}"`).join(", ")}. If you changed that text, update CONSOLE_PAGE_MARKERS in scripts/check-build.mjs.`);
  const otherAssistant = DASHBOARD_ASSISTANT_MARKERS.filter((m) => bundle.includes(m));
  if (otherAssistant.length) fail(`the console bundle contains the dashboard Assistant's answers: ${otherAssistant.map((m) => `"${m}"`).join(", ")}.`);
  const ownAssistant = CONSOLE_ASSISTANT_MARKERS.filter((m) => !bundle.includes(m));
  if (ownAssistant.length) fail(`the console bundle is missing the Console Assistant's text: ${ownAssistant.map((m) => `"${m}"`).join(", ")}. If you changed that text, update CONSOLE_ASSISTANT_MARKERS in scripts/check-build.mjs.`);
  if (styles.includes(SCHEDULE_CSS_MARKER)) fail(`the console bundle contains the Schedules page's styles ("${SCHEDULE_CSS_MARKER}").`);
  if (bundle.includes(THREE_MARKER)) fail("the console bundle contains Three.js, which only the public landing page uses.");
  // Import lots and the Console Assistant ship in this bundle; their tests take a second or two.
  runTests("./test-import.mjs", "the lot import's", "test:import");
  runTests("./test-console-assistant.mjs", "the Console Assistant's", "test:console-assistant");
} else {
  if (bundle.includes(CONSOLE_MARKER)) fail(`the ${expected} bundle contains company console code ("${CONSOLE_MARKER}").`);
  const leaked = CONSOLE_PAGE_MARKERS.filter((m) => bundle.includes(m));
  if (leaked.length) fail(`the ${expected} bundle contains company console pages: ${leaked.map((m) => `"${m}"`).join(", ")}.`);
  const missing = DASHBOARD_MARKERS.filter((m) => !bundle.includes(m));
  if (missing.length) fail(`the ${expected} bundle is missing dashboard text it should have: ${missing.map((m) => `"${m}"`).join(", ")}. If you changed that text, update DASHBOARD_MARKERS in scripts/check-build.mjs.`);
  const otherAssistant = CONSOLE_ASSISTANT_MARKERS.filter((m) => bundle.includes(m));
  if (otherAssistant.length) fail(`the ${expected} bundle contains the Console Assistant: ${otherAssistant.map((m) => `"${m}"`).join(", ")}.`);
  const ownAssistant = DASHBOARD_ASSISTANT_MARKERS.filter((m) => !bundle.includes(m));
  if (ownAssistant.length) fail(`the ${expected} bundle is missing the dashboard Assistant's text: ${ownAssistant.map((m) => `"${m}"`).join(", ")}. If you changed that text, update DASHBOARD_ASSISTANT_MARKERS in scripts/check-build.mjs.`);
  // The Assistant ships in this bundle: its phrasing tests take well under a second.
  runTests("./test-assistant.mjs", "the Assistant's", "test:assistant");
  if (!styles.includes(SCHEDULE_CSS_MARKER)) fail(`the ${expected} bundle is missing the Schedules page's styles ("${SCHEDULE_CSS_MARKER}").`);
  const entry = (readFileSync(join(dir, "index.html"), "utf8").match(/<script[^>]+src="\/assets\/([^"]+\.js)"/) || [])[1];
  if (!entry) fail(`${dir}/index.html loads no script from assets/. Run ${BUILD_CMD[expected]} again.`);
  if (readFileSync(join(dir, "assets", entry), "utf8").includes(THREE_MARKER)) fail(`the ${expected} entry script (${entry}) contains Three.js: every dashboard page would download it. Load it with import() from the landing page only.`);
  if (!scripts.some((s) => s.includes(THREE_MARKER))) fail(`the ${expected} bundle has no Three.js chunk, so the landing page's 3D curb is missing.`);
  // The landing page's LED font and copy rules.
  runTests("./test-landing.mjs", "the landing page", "test:landing");
  // Timed states ship in this bundle: the evaluator and runner tests need no network.
  runTests("./test-schedule.mjs", "the timed states", "test:schedule");
  // Customer scoping decides which customer's lots and curbs each account sees.
  runTests("./test-scope.mjs", "the customer scoping", "test:scope");
}

if (!report(checkContrast())) {
  fail("a site theme fails the contrast check (see above). Fix src/themes.css, then rebuild.");
}

console.log(`  Build check passed: ${dir}/ is a ${expected} build from ${info.builtAt}.`);
