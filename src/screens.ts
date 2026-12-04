// Front 72x16 RGB and back 160x80 grey. Device fonts are ASCII only.

import type { Element } from "./device.ts";

const WHITE = "#FFFFFFFF";
const DIM = "#777777FF";
const GREY = "#AAAAAAFF";
const GREEN = "#30D060FF";
const AMBER = "#FFB000FF";
const RED = "#FF4030FF";
const YELLOW = "#FFE030FF";
/** The "+1" after a drink: white, then green, fading out as it rises. */
/** The +1: it appears in the middle, bobs up a little, down a little, then shoots up and off the screen. */
const PLUS_Y = [3, 2, 1, 2, 3, 4, 3, 1, -3, -8, -14];
const PLUS = ["#FFFFFFFF", "#FFFFFFFF", "#FFFFFFFF", "#C0FFC8FF", "#C0FFC8FF", "#60F080FF", "#60F080FF", "#30D060FF", "#30D060FF", "#209040FF", "#209040FF"];
export const PLUS_FRAMES = PLUS_Y.length;

function text(id: string, x: number, y: number, value: string, font: string, color: string, display = "front"): Element {
  return { id, type: "text", x, y, text: value, font, color, display, z_index: 1 };
}

function scrolling(id: string, x: number, y: number, value: string, font: string, color: string, width: number): Element {
  return { ...text(id, x, y, value, font, color), width, scroll_rate: 1200, scroll_start_delay: 1200, scroll_repeat_delay: 1500 };
}

function right(el: Element): Element {
  return { ...el, align: "top_right" };
}

function rect(id: string, x: number, y: number, width: number, height: number, color: string): Element {
  return { id, type: "rectangle", x, y, width, height, fill: "solid", fill_colors: [color], border_width: 0, display: "front", z_index: 1 };
}

/** The per mille sign, which the ASCII fonts lack: a percent sign with a second ring. */
const PERMILLE = ["XX....X...", "XX...X....", "....X.....", "...X......", "..X.......", ".X...XX.XX", "X....XX.XX"];

function permille(x: number, y: number, color = GREY): Element[] {
  const out: Element[] = [];
  PERMILLE.forEach((row, dy) => {
    for (let dx = 0; dx < row.length; dx++) if (row[dx] === "X") out.push(rect(`pm_${dy}_${dx}`, x + dx, y + dy, 1, 1, color));
  });
  return out;
}

/** What the screens are told: the numbers come ready to print. */
export type Status = {
  level: string;
  unit: string;
  /** "over" the limit, "under" it, or "zero". */
  state: "over" | "under" | "zero";
  rising: boolean;
  /** "1:35" until under the limit, or null when already there. */
  until: string | null;
  /** The clock time it gets there, "23:40" or "11:40p". */
  clock: string | null;
  /** What the front shows for it, as the settings say: "~1:35" or "~23:40". */
  front: string | null;
  /** The level as a share of the limit, for the bar along the bottom; may exceed 1. */
  share: number;
  /** The level itself is at or over the limit, not only headed there. */
  exceeded: boolean;
};

function stateColor(s: Status): string {
  return s.state === "over" ? AMBER : s.state === "under" ? GREEN : DIM;
}

/** The level big on the left, the way it is going and the time to the limit on the right. */
export function mainScreen(s: Status): Element[] {
  const color = stateColor(s);
  // Large digits are 7 px apart, the point 3.
  let w = 0;
  for (const c of s.level) w += c === "." ? 3 : 7;
  const ux = 1 + w + 2;
  // At or under the limit, everything is green; still 0 but on its way up, yellow.
  const fine = !s.exceeded;
  const coming = s.rising && Number(s.level) === 0;
  const ok = coming ? YELLOW : GREEN;
  const out: Element[] = [text("level", 1, 1, s.level, "large", fine ? ok : WHITE)];
  if (s.unit === "o/oo") out.push(...permille(ux, 6, fine ? ok : GREY));
  else out.push(text("unit", ux, 6, s.unit, "small", fine ? ok : DIM));
  const trend = s.state === "zero" ? "sober" : s.rising ? "rising" : "falling";
  out.push(right(text("trend", 71, 1, trend, "tiny", fine ? ok : s.rising ? AMBER : GREY)));
  out.push(right(text("until", 71, 8, s.front ? s.front : s.state === "zero" ? "" : "under", "tiny", fine ? ok : color)));
  // A thin line along the bottom: full is the limit, red past it.
  const fill = Math.min(72, Math.round(72 * Math.min(1, s.share)));
  out.push(rect("track", 0, 15, 72, 1, "#222222FF"));
  if (fill > 0) out.push({ ...rect("fill", 0, 15, fill, 1, s.share >= 1 ? (s.share >= 2 ? RED : AMBER) : GREEN), z_index: 2 });
  return out;
}

/** The colour of a drink's name in the list: roughly the colour of the drink. */
const DRINK_COLORS: Record<string, string> = {
  Beer: "#FFB000FF",
  Wine: "#E0405AFF",
  Prosecco: "#F5E27AFF",
  Vodka: "#D8ECFFFF",
  Whisky: "#D9873AFF",
  Gin: "#9FE3C8FF",
  Rum: "#C8783CFF",
  Tequila: "#E8D85AFF",
  Jager: "#7FB040FF",
  Shot: "#FF6A5AFF",
  Cocktail: "#FF6EC0FF",
  Spritz: "#FF7A20FF",
  Cider: "#B8E040FF",
};

export function drinkColor(name: string): string {
  return DRINK_COLORS[name] ?? WHITE;
}

/** The drink under the wheel: name in its colour and size; a "+1" rises on the right when it is added. */
export function pickScreen(name: string, detail: string, color: string, plusFrame: number): Element[] {
  const out = [scrolling("level", 1, 0, name, "small", color, plusFrame >= 0 ? 52 : 70), text("unit", 1, 9, detail, "tiny", GREY)];
  if (plusFrame >= 0) out.push(right(text("trend", 70, PLUS_Y[Math.min(plusFrame, PLUS_Y.length - 1)]!, "+1", "normal", PLUS[Math.min(plusFrame, PLUS.length - 1)]!)));
  return out;
}

/** One step of a drink's settings: what is being set, its value big. */
export function editScreen(what: string, value: string): Element[] {
  // The value sits on the right; the label scrolls in what is left of the screen, so they never overlap.
  let w = 0;
  for (const c of value) w += c === " " || c === "." ? 3 : 6;
  return [scrolling("level", 1, 0, what, "small", GREY, Math.max(10, 70 - w - 2)), right(text("trend", 71, 4, value, "normal", WHITE))];
}

export function flashScreen(line: string, detail: string): Element[] {
  return [scrolling("level", 1, 0, line, "small", GREEN, 70), text("unit", 1, 9, detail, "tiny", GREY)];
}

export function confirmNewScreen(): Element[] {
  return [text("level", 1, 0, "NEW EVENING?", "small", WHITE), text("unit", 1, 9, "OK yes, Back no", "tiny", DIM)];
}

const RULES = ["Wheel: pick a drink. Start: add it", "OK on a drink: its size and %", "Hold OK: take back the last one", "Hold Start: new evening"];

/** The back: the level and its outlook, the evening's drinks, and the warning that it is a guess. */
export function backScreen(s: Status, drinks: string[], total: number): Element[] {
  const out: Element[] = [text("b_title", 2, 2, `TIPSY  ${s.level} ${s.unit === "o/oo" ? "per mille" : s.unit}  ${s.state === "zero" ? "" : s.rising ? "rising" : "falling"}`, "small", WHITE, "back")];
  const outlook = s.state === "zero" ? "Nothing in the blood." : s.until ? `Under the limit in ~${s.until}, at ~${s.clock}` : "Under the limit.";
  out.push(text("b_out", 2, 13, outlook, "small", GREY, "back"));
  // Before the first drink: the few buttons there are.
  if (drinks.length === 0) RULES.forEach((line, i) => out.push(text(`b_d${i}`, 2, 26 + i * 9, line, "small", DIM, "back")));
  drinks.forEach((line, i) => out.push(text(`b_d${i}`, 2, 26 + i * 9, line, "small", GREY, "back")));
  // With drinks on the list the rules are gone: how to take one back stays.
  if (drinks.length > 0) out.push(text("b_undo", 2, 63, "Hold OK: undo the last drink", "tiny", DIM, "back"));
  if (total > drinks.length) out.push(right(text("b_more", 140, 2, `${total} in all`, "small", DIM, "back")));
  out.push(text("b_warn", 2, 70, "Estimate only.", "small", WHITE, "back"));
  return out;
}
