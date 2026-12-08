import { allAbsorbed, belowAt, levelAt, rising, type Body, type Drink, type Taken } from "./bac.ts";
import { APP, displayClear, displayDraw, outstanding, playStock, readSettings, type Element } from "./device.ts";
import * as screens from "./screens.ts";

// ---------------------------------------------------------------- settings

const SETTINGS_VERSION = 2;
const ML_PER_OZ = 29.5735;
const KG_PER_LB = 0.45359237;

let us = false;
let showAs: "permille" | "percent" | "mg" = "permille";
let body: Body = { kg: 70, r: 0.68 };
/** The limit in per mille. */
let limit = 0.2;
let sound = true;
/** The front shows when you are under the limit as the time left or as a clock time. */
let timeAs: "left" | "clock24" | "clock12" = "left";

function applySettings(v: Record<string, unknown>) {
  timeAs = v["time_as"] === "clock24" ? "clock24" : v["time_as"] === "clock12" ? "clock12" : "left";
  us = v["units"] === "us";
  showAs = v["show_as"] === "percent" ? "percent" : v["show_as"] === "mg" ? "mg" : "permille";
  const w = typeof v["weight"] === "number" && v["weight"] > 0 ? v["weight"] : 70;
  body = { kg: us ? w * KG_PER_LB : w, r: v["sex"] === "female" ? 0.55 : v["sex"] === "male" ? 0.68 : 0.615 };
  limit = (typeof v["limit"] === "number" && v["limit"] >= 0 ? v["limit"] : 20) / 100;
  sound = v["sound"] !== false;
}

// ---------------------------------------------------------------- drinks

type Named = Drink & { name: string };

/** The usual drinks, each in its usual serving: [name, ml, oz, abv]. OK on one changes its size and strength. */
const USUAL: [string, number, number, number][] = [
  ["Beer", 500, 12, 5],
  ["Wine", 150, 5, 12],
  ["Prosecco", 125, 5, 11],
  ["Vodka", 40, 1.5, 40],
  ["Whisky", 40, 1.5, 40],
  ["Gin", 40, 1.5, 40],
  ["Rum", 40, 1.5, 40],
  ["Tequila", 40, 1.5, 38],
  ["Liqueur", 20, 1, 35],
  ["Shot", 40, 1.5, 40],
  ["Cocktail", 150, 5, 14],
  ["Spritz", 200, 7, 8],
  ["Cider", 500, 12, 5],
  ["Custom", 330, 12, 5],
];

/** The usual drinks, with the size and strength the user set for each. */
function usual(): Named[] {
  return USUAL.map(([name, ml, oz, abv]) => {
    const t = tuned[name];
    return t ? { name, ml: t.ml, abv: t.abv } : { name, ml: us ? oz * ML_PER_OZ : ml, abv };
  });
}
const RECENT = 2;

function size(ml: number): string {
  if (!us) return `${Math.round(ml)} ml`;
  const oz = Math.round((ml / ML_PER_OZ) * 2) / 2;
  return `${oz} oz`;
}

function abvText(abv: number): string {
  return `${abv}%`;
}

function describe(d: Drink): string {
  return `${size(d.ml)} ${abvText(d.abv)}`;
}

const same = (a: Drink, b: Drink) => Math.abs(a.ml - b.ml) < 1 && a.abv === b.abv;

// ---------------------------------------------------------------- state

type Saved = { drinks: Taken[]; recent: Named[]; armed: boolean; tuned?: Record<string, Drink> };

const STORE_KEY = "evening";
let drinks: Taken[] = [];
/** The last drinks added, newest first, so a second round is one press away. */
let recent: Named[] = [];
/** The level has been over the limit since the last chime. */
let armed = false;
/** Size and strength the user set for a drink of the list, by its name. */
let tuned: Record<string, Drink> = {};

type Mode = "main" | "pick" | "volume" | "abv" | "flash" | "confirm";
/** Frames of the "+1" after a drink is added; -1 when none shows. */
let plusFrame = -1;
let plusTimer: ReturnType<typeof setInterval> | undefined;
const PLUS_FRAMES = screens.PLUS_FRAMES;
let mode: Mode = "main";
let pick = 0;
let draft: Named = { name: "Custom", ml: 330, abv: 5 };
/** The drink as it was before its settings were opened. */
let editing: Named = draft;
let flash: { line: string; detail: string } = { line: "", detail: "" };

let stopped = false;
let unbindInput: BusyUnbind | undefined;
let ticker: ReturnType<typeof setInterval> | undefined;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let resendTimer: ReturnType<typeof setTimeout> | undefined;

function save() {
  try {
    const saved: Saved = { drinks, recent, armed, tuned };
    localStorage.setItem(STORE_KEY, JSON.stringify(saved));
  } catch (err) {
    report(err, "save");
  }
}

function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return;
    const s = JSON.parse(raw) as Partial<Saved>;
    if (Array.isArray(s.drinks)) drinks = s.drinks.filter((d) => d && typeof d.at === "number" && d.ml > 0 && d.abv > 0);
    if (Array.isArray(s.recent)) recent = s.recent.filter((d) => d && d.ml > 0 && d.abv > 0).slice(0, RECENT);
    armed = s.armed === true;
    if (s.tuned && typeof s.tuned === "object") tuned = s.tuned;
  } catch (err) {
    report(err, "load");
  }
}

function report(err: unknown, context: string) {
  console.error(`${APP}: ${context}: ${err instanceof Error ? err.message : String(err)}`);
}

/** The wheel's list: the last drinks first ("Cider again"), then every usual one, the last ones too. */
function choices(): Named[] {
  return [...recent, ...usual()];
}

/** "Cider again"; when both last drinks are ciders, set up differently: "Cider #1 again" and "Cider #2 again". */
function pickLabel(i: number, c: Named): string {
  if (i >= recent.length) return c.name;
  const twins = recent.filter((r) => r.name === c.name);
  return twins.length > 1 ? `${c.name} #${twins.indexOf(recent[i]!) + 1} again` : `${c.name} again`;
}

function add(d: Named) {
  const now = Date.now();
  // Where the cursor was: in the last drinks at the top, or in the usual list below them.
  const fromUsual = mode === "pick" && pick >= recent.length ? pick - recent.length : -1;
  // A drink long after everything has cleared starts a new evening.
  if (drinks.length > 0 && levelAt(drinks, body, now) < 0.005 && allAbsorbed(drinks, now)) {
    drinks = [];
    recent = [];
  }
  drinks.push({ name: d.name, ml: d.ml, abv: d.abv, at: now });
  // Keep the evening small: past drinks long since gone add nothing.
  if (drinks.length > 40) drinks.shift();
  recent = [d, ...recent.filter((r) => !(r.name === d.name && same(r, d)))].slice(0, RECENT);
  save();
  // The list stays open on the drink, so another round is one more press; the +1 shows right there.
  mode = "pick";
  // The cursor stays on the line pressed: in the usual list it keeps its place under the last drinks, which
  // may have grown; a last drink moves to the top, and so does the cursor.
  pick = fromUsual >= 0 ? recent.length + fromUsual : 0;
  later(8000);
  showPlus();
}

/** "+1" on the right of the drinks list, rising and fading out. */
function showPlus() {
  if (plusTimer !== undefined) clearInterval(plusTimer);
  plusFrame = 0;
  plusTimer = setInterval(() => {
    plusFrame++;
    if (plusFrame >= PLUS_FRAMES) {
      if (plusTimer !== undefined) clearInterval(plusTimer);
      plusTimer = undefined;
      plusFrame = -1;
    }
    paint();
  }, 55);
}

function undoLast() {
  const last = drinks.pop();
  if (!last) return;
  save();
  flash = { line: `- ${last.name}`, detail: "taken back" };
  mode = "flash";
  later(2000);
}

function newEvening() {
  drinks = [];
  // The last drinks belong to the evening that ended.
  recent = [];
  armed = false;
  save();
}

/** Size, then strength, of the drink under the wheel. */
function adjust(from: Named) {
  draft = { ...from };
  mode = "volume";
  later(20_000);
}

/** The last OK of the settings: the drink keeps its new size and strength, back in the list on it. */
function keepDraft() {
  const d = draft;
  const i = recent.findIndex((r) => r.name === d.name && same(r, editing));
  if (i >= 0) recent[i] = { ...d };
  else tuned[d.name] = { ml: d.ml, abv: d.abv };
  save();
  mode = "pick";
  const list = choices();
  const at = list.findIndex((c) => c.name === d.name && same(c, d));
  pick = at >= 0 ? at : 0;
  later(8000);
}

/** Back to the main screen after a while without input. */
function later(ms: number) {
  if (idleTimer !== undefined) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    idleTimer = undefined;
    mode = "main";
    paint();
  }, ms);
}

// ---------------------------------------------------------------- status

function formatLevel(permille: number): { level: string; unit: string } {
  if (showAs === "percent") return { level: (permille / 10).toFixed(3).replace(/^0/, ""), unit: "%" };
  if (showAs === "mg") return { level: String(Math.round(permille * 100)), unit: "mg" };
  return { level: permille.toFixed(2), unit: "o/oo" };
}

function hm(ms: number): string {
  const m = Math.ceil(ms / 60_000);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}

function clockAt(t: number): string {
  const d = new Date(t);
  const mm = String(d.getMinutes()).padStart(2, "0");
  if (timeAs === "clock12") {
    const h = d.getHours();
    return `${h % 12 === 0 ? 12 : h % 12}:${mm}${h < 12 ? "a" : "p"}`;
  }
  return `${String(d.getHours()).padStart(2, "0")}:${mm}`;
}

function status(now: number): screens.Status {
  const level = levelAt(drinks, body, now);
  const done = allAbsorbed(drinks, now);
  const zero = level < 0.005 && done;
  const over = !zero && (level >= limit || !done);
  const at = over ? belowAt(drinks, body, limit, now) : null;
  return {
    ...formatLevel(level),
    state: zero ? "zero" : over ? "over" : "under",
    rising: !zero && rising(drinks, body, now),
    until: at === null ? null : hm(at - now),
    clock: at === null ? null : clockAt(at),
    front: at === null ? null : `~${timeAs === "left" ? hm(at - now) : clockAt(at)}`,
    share: limit > 0 ? level / limit : level > 0 ? 1 : 0,
    exceeded: level >= limit && !zero,
  };
}

/** The chime: once each time the level comes down under the limit. */
function checkLimit(s: screens.Status) {
  if (s.exceeded) {
    if (!armed) {
      armed = true;
      save();
    }
    return;
  }
  if (!armed || s.state === "over") return;
  armed = false;
  save();
  if (sound) playStock("shared/sounds/calendar_reminder_ends.snd").catch((err) => report(err, "sound"));
}

// ---------------------------------------------------------------- painting

let sent: Record<string, string> = {};
let held = false;

function front(s: screens.Status): Element[] {
  switch (mode) {
    case "main":
      return screens.mainScreen(s);
    case "pick": {
      const list = choices();
      const c = list[pick % list.length]!;
      return screens.pickScreen(pickLabel(pick % list.length, c), describe(c), screens.drinkColor(c.name), plusFrame);
    }
    case "volume":
      return screens.editScreen(`${draft.name}: size`, size(draft.ml));
    case "abv":
      return screens.editScreen(`${draft.name}: %`, abvText(draft.abv));
    case "flash":
      return screens.flashScreen(flash.line, flash.detail);
    case "confirm":
      return screens.confirmNewScreen();
  }
}

function backLines(): string[] {
  const out: string[] = [];
  for (let i = drinks.length - 1; i >= 0 && out.length < 4; i--) {
    const d = drinks[i]!;
    out.push(`${clockAt(d.at)}  ${d.name}  ${describe(d)}`);
  }
  return out;
}

function settled() {
  if (held) paint();
}

function failedDraw(err: unknown) {
  report(err, "draw");
  sent = {};
  if (resendTimer === undefined && !stopped) {
    resendTimer = setTimeout(() => {
      resendTimer = undefined;
      paint();
    }, 1000);
  }
}

function paint() {
  if (stopped) return;
  if (outstanding() > 0) {
    held = true;
    return;
  }
  held = false;

  let elements: Element[];
  try {
    const s = status(Date.now());
    checkLimit(s);
    elements = front(s).concat(screens.backScreen(s, backLines(), drinks.length));
  } catch (err) {
    report(err, "render");
    return;
  }

  const changed: Element[] = [];
  const seen: Record<string, boolean> = {};
  for (const el of elements) {
    seen[el.id] = true;
    const json = JSON.stringify(el);
    if (sent[el.id] !== json) {
      sent[el.id] = json;
      changed.push(el);
    }
  }
  const stale: string[] = [];
  for (const id in sent) {
    if (!seen[id]) {
      stale.push(id);
      delete sent[id];
    }
  }
  if (changed.length > 0) displayDraw(changed).then(settled, failedDraw);
  if (stale.length > 0) displayClear(stale).then(settled, failedDraw);
}

// ---------------------------------------------------------------- input

function stepVolume(ml: number, delta: number): number {
  if (us) {
    // Half an ounce up to 40, then 5 at a time, up to 330 oz (about 9999 ml).
    const oz = Math.round((ml / ML_PER_OZ) * 2) / 2;
    const step = oz < 40 || (oz === 40 && delta < 0) ? 0.5 : 5;
    return Math.min(330, Math.max(0.5, Math.round(oz / step) * step + delta * step)) * ML_PER_OZ;
  }
  // 10 ml steps up to 100, 50 up to 1000, then 100; never more than 9999 ml, the most that fits on the screen.
  const step = ml < 100 || (ml === 100 && delta < 0) ? 10 : ml < 1000 || (ml === 1000 && delta < 0) ? 50 : 100;
  return Math.min(9999, Math.max(10, Math.round(ml / step) * step + delta * step));
}

function stepAbv(abv: number, delta: number): number {
  const step = abv < 15 || (abv === 15 && delta < 0) ? 0.5 : 1;
  return Math.min(96, Math.max(0.5, Math.round(abv / step) * step + delta * step));
}

function onWheel(delta: number) {
  switch (mode) {
    case "main":
    case "flash":
      mode = "pick";
      pick = delta > 0 ? 0 : choices().length - 1;
      break;
    case "pick": {
      const n = choices().length;
      pick = (pick + delta + n) % n;
      break;
    }
    case "volume":
      draft = { ...draft, ml: stepVolume(draft.ml, delta) };
      break;
    case "abv":
      draft = { ...draft, abv: stepAbv(draft.abv, delta) };
      break;
    case "confirm":
      return;
  }
  later(mode === "volume" || mode === "abv" ? 20_000 : 8000);
}

function onOk() {
  switch (mode) {
    case "main":
    case "flash":
      // OK opens the list at the last drink.
      mode = "pick";
      pick = 0;
      later(8000);
      break;
    case "pick": {
      // OK opens the drink's settings: size, then strength.
      const list = choices();
      editing = list[pick % list.length]!;
      adjust(editing);
      break;
    }
    case "volume":
      mode = "abv";
      later(20_000);
      break;
    case "abv":
      keepDraft();
      break;
    case "confirm":
      newEvening();
      mode = "main";
      break;
  }
}

function stop() {
  if (stopped) return;
  stopped = true;
  for (const t of [idleTimer, resendTimer]) if (t !== undefined) clearTimeout(t);
  if (ticker !== undefined) clearInterval(ticker);
  if (plusTimer !== undefined) clearInterval(plusTimer);
  idleTimer = resendTimer = ticker = plusTimer = undefined;
  const unbind = unbindInput;
  unbindInput = undefined;
  if (unbind !== undefined) setTimeout(unbind, 0);
}

function onInput(event: BusyInputEvent) {
  if (stopped) return;
  if (event.key === "encoder") onWheel(event.delta);
  else if (event.key === "back") {
    if (event.action !== "short") return;
    // Back steps out of whatever is open, then leaves: from a drink's settings to the list, unchanged.
    if (mode === "main") {
      stop();
      return;
    }
    if (mode === "volume" || mode === "abv") {
      mode = "pick";
      later(8000);
    } else mode = "main";
  } else if (event.key === "ok" && event.action === "short") onOk();
  else if (event.key === "ok" && event.action === "long") undoLast();
  else if (event.key === "start" && event.action === "long") {
    mode = "confirm";
    later(10_000);
  } else if (event.key === "start" && event.action === "short") {
    if (mode === "pick") {
      // Start adds the drink under the wheel, as it is set.
      const list = choices();
      add(list[pick % list.length]!);
    } else if (mode === "volume" || mode === "abv") return;
    else {
      // Elsewhere Start opens the list from the top: the last drinks, then the usual ones.
      mode = "pick";
      pick = 0;
      later(8000);
    }
  } else return;
  paint();
}

// ---------------------------------------------------------------- start

async function start() {
  applySettings((await readSettings(SETTINGS_VERSION)) ?? {});
  if (stopped) return;
  load();
  paint();
  // The level changes slowly: twice a minute is plenty.
  ticker = setInterval(paint, 30_000);
}

function main(): void {
  unbindInput = listen("input", onInput);
  start().catch((err) => {
    report(err, "start");
    paint();
  });
}

main();
