// A Widmark estimate of blood alcohol, in per mille (grams per litre, near enough).
// Each drink is absorbed evenly over ABSORB_MS; the body clears BURN_PER_HOUR all the while.

export type Drink = {
  /** Volume, ml. */
  ml: number;
  /** Alcohol by volume, percent. */
  abv: number;
};

export type Taken = Drink & { at: number; name: string };

export type Body = {
  kg: number;
  /** Widmark's body water factor: about 0.68 for men, 0.55 for women. */
  r: number;
};

const ETHANOL_G_PER_ML = 0.789;
const ABSORB_MS = 45 * 60_000;
const BURN_PER_HOUR = 0.15;
const STEP_MS = 60_000;
const HOUR_MS = 3_600_000;

export function grams(d: Drink): number {
  return (d.ml * d.abv * ETHANOL_G_PER_ML) / 100;
}

/** How much of a drink's alcohol has reached the blood by `t`, as a fraction. */
function absorbed(d: Taken, t: number): number {
  if (t <= d.at) return 0;
  return Math.min(1, (t - d.at) / ABSORB_MS);
}

/**
 * The level at `until`, walked minute by minute from the first drink so that clearing
 * stops at zero and starts again with the next drink.
 */
export function levelAt(drinks: Taken[], body: Body, until: number): number {
  if (drinks.length === 0) return 0;
  const start = drinks[0]!.at;
  const perGram = 1 / (body.r * body.kg);
  let level = 0;
  let prevIn = 0;
  for (let t = start; t < until; ) {
    const next = Math.min(until, t + STEP_MS);
    let inBlood = 0;
    for (const d of drinks) inBlood += grams(d) * absorbed(d, next);
    level += (inBlood - prevIn) * perGram;
    prevIn = inBlood;
    level = Math.max(0, level - (BURN_PER_HOUR * (next - t)) / HOUR_MS);
    t = next;
  }
  return level;
}

/** Whether everything taken has reached the blood by `t`. */
export function allAbsorbed(drinks: Taken[], t: number): boolean {
  for (const d of drinks) if (absorbed(d, t) < 1) return false;
  return true;
}

/**
 * When the level drops below `limit` for good: after the last drink is absorbed and the level is under it.
 * Null when it is already there; capped a day ahead.
 */
export function belowAt(drinks: Taken[], body: Body, limit: number, now: number): number | null {
  const level = levelAt(drinks, body, now);
  if (level < limit && allAbsorbed(drinks, now)) return null;
  // Find the peak, then clear from there at the steady rate.
  let t = now;
  let lv = level;
  const end = now + 24 * HOUR_MS;
  while (t < end) {
    const next = t + 5 * 60_000;
    const lvNext = levelAt(drinks, body, next);
    if (allAbsorbed(drinks, next) && lvNext <= lv) {
      if (lvNext < limit) return next;
      return Math.min(end, next + ((lvNext - limit) / BURN_PER_HOUR) * HOUR_MS);
    }
    t = next;
    lv = lvNext;
  }
  return end;
}

/** Whether the level is still going up. */
export function rising(drinks: Taken[], body: Body, now: number): boolean {
  if (allAbsorbed(drinks, now)) return false;
  return levelAt(drinks, body, now + 5 * 60_000) > levelAt(drinks, body, now);
}
