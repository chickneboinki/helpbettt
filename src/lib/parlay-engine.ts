import type { TrackingFields } from './parlay-tracking';
// Pure, credit-free betting engine: reads a plain-English ask and picks legs from the candidate pool.
import type { LeagueId } from "./sports";

export type Kind = "prop" | "milestone" | "moneyline" | "spread" | "total";
export type EngineLeg = TrackingFields & { id: string; league: string; kind: Kind; label: string; detail: string; price: number; prob: number; l5?: number | null; l10?: number | null; market?: string; player?: string; side?: "Over" | "Under"; flags?: string[] };

export type AskSpec = {
  leagues: LeagueId[] | null;
  kinds: Set<Kind>;
  /** Kinds that must appear at least once ("for sure gamelines"). */
  required: Kind[];
  legs: number | null;
  minHit: number | null;
  side: "Over" | "Under" | null;
  /** Markets where over/under is still allowed despite "no over/under" (e.g. "unless shots on goal"). */
  ouExceptions: string[];
  markets: string[];
  names: string[];
  avoid: string[];
  risky: boolean;
  live: boolean;
};

const LEAGUE_WORDS: [RegExp, LeagueId][] = [
  [/\bnba\b|basketball/i, "nba"], [/\bnfl\b|football(?! club)/i, "nfl"], [/\bnhl\b|hockey/i, "nhl"], [/\bmlb\b|baseball/i, "mlb"],
  [/\bcfb\b|ncaaf|college football/i, "ncaaf"], [/ncaab|college basketball|cbb\b/i, "ncaab"], [/soccer|premier league|\bepl\b|mls\b/i, "soccer"],
];
const MARKET_WORDS: [RegExp, string][] = [
  [/\bpoints?\b|\bpts\b/i, "point"], [/threes?|3pt|3-pointers?|three pointers?/i, "three"], [/rebounds?|\brebs?\b/i, "rebound"], [/assists?|\bast\b/i, "assist"],
  [/shots? on goal|\bsog\b/i, "shots on goal"], [/\bgoals?\b(?! line)/i, "goal"], [/pass(ing)? ?(yds|yards)/i, "pass"], [/rush(ing)? ?(yds|yards)/i, "rush"],
  [/rec(eiving)? ?(yds|yards)|receptions?/i, "rec"], [/strikeouts?|\bks\b/i, "strikeout"], [/\bhits\b/i, "hit"], [/steals?/i, "steal"], [/blocks?/i, "block"],
];
const NUM_WORDS: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };

/** Payout includes stake; "win" means profit. Explicit odds take precedence. */
export function targetOdds(ask: string, stake: number): number | null {
  const text = ask.toLowerCase().replace(/(\d),(?=\d{3}\b)/g, '$1');
  const amount = '(\\d+(?:\\.\\d+)?)';
  const plus = /\+\s*(\d{3,})\b/.exec(text);
  const explicit = (plus && !/\bwin\s*$/.test(text.slice(0, plus.index)) ? plus : null) ??
    /\b(\d{3,})\s*\+\s*(?:odds|odd\b)/.exec(text) ??
    /\bodds?\s*(?:of|at|:|=|is|to)?\s*\+?\s*(\d{3,})\b/.exec(text) ??
    /\b(\d{3,})\s*\+?\s*odds?\b/.exec(text);
  if (explicit) return Number(explicit[1]);
  if (stake <= 0) return null;
  const win = new RegExp('\\bwin\\s*\\+?\\s*(?:of\\s*)?\\$?' + amount).exec(text);
  if (win) return Math.round(Number(win[1]) / stake * 100);
  const payout = new RegExp('\\b(?:payout|pays?|total return)\\s*(?:(?:of|to|at|is|:|=)\\s*)?\\$?' + amount).exec(text) ??
    new RegExp('\\$?' + amount + '\\s*\\+?\\s*(?:payout|total return)\\b').exec(text);
  return payout && Number(payout[1]) > stake ? Math.round((Number(payout[1]) - stake) / stake * 100) : null;
}

export function parseAsk(ask: string, live = false): AskSpec {
  const a = ask.toLowerCase().replace(/[’']/g, "");
  const leagues = LEAGUE_WORDS.filter(([r]) => r.test(a)).map(([, l]) => l);
  const noOU = /no (over|o\/u|over\s*(\/|or|and)\s*unders?)|not? (any )?over\s*(\/|or|and)\s*unders?|without over|no (straight|regular) (lines|props)/.test(a);
  const noMs = /no milestones?|no alts?/.test(a);
  const propsOnly = /props? only|only (player )?props|all player props|no game ?lines?/.test(a);
  const noMl = /no (money ?lines?|mls?)/.test(a) || propsOnly;
  const gameLines = /game ?lines?/.test(a) && !propsOnly;
  const moneylinesWanted = /money ?lines?|\bmls?\b|to win|winners?/.test(a) && !noMl;
  const spreadsWanted = /spreads?|\bats\b/.test(a) && !/no spreads?/.test(a);
  const totalsWanted = /(game )?totals?|(over|under)s? on (the )?game|team totals?/.test(a) && !/no totals?/.test(a);
  const marketText = a.replace(/\b[\d,]+\s*\+?\s*odds?\b|\bodds?\s*(?:of|at)?\s*\+?[\d,]+/g, '');
  const msWanted = /milestones?|alts?\b|\d+\+/.test(marketText) && !noMs;
  const propsWanted = /player props?|\bprops?\b/.test(a);
  const onlyMs = /only milestones?|milestones? only|all milestones?|just milestones?/.test(a) || (msWanted && noOU && !gameLines && !spreadsWanted && !totalsWanted);

  let kinds: Set<Kind>;
  if (onlyMs) kinds = new Set(["milestone"]);
  else {
    const mentioned = new Set<Kind>();
    if (gameLines) { mentioned.add("spread"); mentioned.add("total"); if (!noMl) mentioned.add("moneyline"); }
    if (moneylinesWanted) mentioned.add("moneyline");
    if (spreadsWanted) mentioned.add("spread");
    if (totalsWanted) mentioned.add("total");
    if (msWanted) mentioned.add("milestone");
    if (propsWanted) { mentioned.add("milestone"); mentioned.add("prop"); }
    kinds = mentioned.size ? mentioned : new Set<Kind>(["moneyline", "prop", "milestone", "spread", "total"]);
  }
  if (noOU) { kinds.delete("prop"); kinds.delete("total"); }
  if (noMs) kinds.delete("milestone");
  if (noMl) kinds.delete("moneyline");
  if (propsOnly) { kinds.delete("spread"); kinds.delete("total"); }
  if (/no spreads?/.test(a)) kinds.delete("spread");
  if (/no totals?/.test(a)) kinds.delete("total");

  const required: Kind[] = [];
  if (gameLines) {
    const requiredLine = kinds.has("spread") ? "spread" : kinds.has("total") ? "total" : kinds.has("moneyline") ? "moneyline" : null;
    if (requiredLine) required.push(requiredLine);
  } else if (moneylinesWanted && kinds.has("moneyline")) required.push("moneyline");

  const ouExceptions: string[] = [];
  const unless = /(unless|except|but|besides)\s+(?:its |it is |for |on )?([a-z ]{3,30})/.exec(a);
  if (noOU && unless) for (const [r, m] of MARKET_WORDS) if (r.test(unless[2] ?? "")) ouExceptions.push(m);
  if (ouExceptions.length) kinds.add("prop");

  const legWord = /\b(\d{1,2}|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)[\s-]*(leg|pick|team|man|bet|selection)s?\b/.exec(a);
  const legs = legWord ? Math.min(25, Math.max(1, Number(legWord[1]) || NUM_WORDS[legWord[1] ?? ""] || 0)) || null : null;
  const pct = /(\d{2,3})\s*%/.exec(a);
  const minHit = pct ? Math.min(100, Number(pct[1])) : /perfect|100 ?percent|every game|never missed|5\/5|10\/10/.test(a) ? 100 : /\blocks?\b|high (chance|probability|prob|hit rate)/.test(a) ? 80 : null;
  const side = /only unders?|unders? only|all unders?|just unders?/.test(a) ? "Under" : /only overs?|overs? only|all overs?/.test(a) ? "Over" : null;
  const markets = MARKET_WORDS.filter(([r]) => r.test(a.replace(/(unless|except|but|besides)\s+[a-z ]{3,30}/, ""))).map(([, m]) => m);
  const quoted = [...ask.matchAll(/"([^"]{2,40})"/g)].map((m) => m[1]!.toLowerCase());
  const avoid = [...a.matchAll(/(?:no|not|avoid|without|exclude|fade)\s+([a-z]{3,}(?: [a-z]{3,})?)/g)].map((m) => m[1]!).filter((w) => !/^(over|under|money|milestone|alt|prop|spread|total|game|live|ml|o\/u|straight|regular)/.test(w));
  return { leagues: leagues.length ? leagues : null, kinds, required, legs, minHit, side, ouExceptions, markets, names: quoted, avoid, risky: /risky|long ?shot|lotto|big payout|huge/.test(a), live: live || /\blive\b|in[- ]?play|right now|currently|in progress/.test(a) };
}

/** Whether a leg satisfies the parsed ask's hard rules. */
export function fits(c: EngineLeg, s: AskSpec): boolean {
  if (s.leagues && !s.leagues.some((league) => league === c.league)) return false;
  const text = `${c.label} ${c.detail} ${c.market ?? ""}`.toLowerCase();
  if (c.kind === "prop" && !s.kinds.has("prop")) return false;
  if (c.kind === "prop" && s.ouExceptions.length && !s.ouExceptions.some((m) => text.includes(m))) return false;
  if (c.kind !== "prop" && !s.kinds.has(c.kind)) return false;
  if (s.side && (c.kind === "prop" || c.kind === "total") && c.side !== s.side) return false;
  if (s.markets.length && (c.kind === "prop" || c.kind === "milestone") && !s.markets.some((m) => text.includes(m))) return false;
  if (s.minHit !== null && (c.kind === "prop" || c.kind === "milestone") && c.l5 != null && c.l5 < s.minHit) return false;
  if (s.avoid.some((w) => text.includes(w))) return false;
  return true;
}

const dec = (p: number) => (p > 0 ? 1 + p / 100 : 1 + 100 / -p);
const groupOf = (c: EngineLeg) => (c.player ? `${c.player}|${c.market}` : c.detail + (c.kind === "total" ? "|t" : "|g"));

/** Ranking score: hit chance first, then consistency and value. */
export function score(c: EngineLeg, s: AskSpec): number {
  let v = c.prob;
  if (c.l5 != null && c.l10 != null) v += 0.05 * ((c.l5 + c.l10) / 200);
  if (c.l5 === 100 && c.l10 != null && c.l10 >= 90) v += 0.03;
  if (c.flags?.includes("questionable")) v -= 0.12;
  if (c.flags?.includes("no-log")) v -= 0.05;
  if (s.risky) v += 0.02 * Math.log(dec(c.price));
  if (s.names.some((n) => `${c.label} ${c.detail}`.toLowerCase().includes(n))) v += 1;
  return v;
}

/** Picks legs honoring kinds, required kinds, leg count and target odds; one leg per player+stat and per game line. */
export function pickLegs(pool: EngineLeg[], s: AskSpec, target: number | null): EngineLeg[] {
  const ranked = pool.filter((c) => fits(c, s)).sort((a, b) => score(b, s) - score(a, s));
  const out: EngineLeg[] = [];
  const used = new Set<string>();
  const perGame = new Map<string, number>();
  const take = (c: EngineLeg) => { out.push(c); used.add(groupOf(c)); perGame.set(c.detail, (perGame.get(c.detail) ?? 0) + 1); };
  const ok = (c: EngineLeg) => !used.has(groupOf(c)) && !out.includes(c) && (perGame.get(c.detail) ?? 0) < (s.legs && s.legs > 6 ? 4 : 3);
  for (const k of s.required) { const c = ranked.find((x) => x.kind === k && ok(x)); if (c) take(c); }
  const goal = target ? 1 + target / 100 : null;
  const max = s.legs ?? 25;
  const total = () => out.reduce((t, c) => t * dec(c.price), 1);
  for (const c of ranked) {
    if (out.length >= max) break;
    if (!s.legs && (goal ? total() >= goal : out.length >= 4)) break;
    if (ok(c)) take(c);
  }
  // Every target gets real, compatible upgrades, even without an explicit leg count.
  if (goal) {
    for (let i = 0; i < 40 && total() < goal; i++) {
      let best: { old: EngineLeg; next: EngineLeg; cost: number } | null = null;
      for (const old of out) {
        for (const next of ranked) {
          if (out.includes(next) || dec(next.price) <= dec(old.price)) continue;
          if (s.required.includes(old.kind) && out.filter(c => c.kind === old.kind).length === 1 && next.kind !== old.kind) continue;
          if (s.names.some(n => `${old.label} ${old.detail}`.toLowerCase().includes(n)) && !s.names.every(n => !`${old.label} ${old.detail}`.toLowerCase().includes(n) || `${next.label} ${next.detail}`.toLowerCase().includes(n))) continue;
          if (used.has(groupOf(next)) && groupOf(next) !== groupOf(old)) continue;
          if ((perGame.get(next.detail) ?? 0) - (next.detail === old.detail ? 1 : 0) >= (s.legs && s.legs > 6 ? 4 : 3)) continue;
          const gain = Math.log(dec(next.price) / dec(old.price));
          const cost = Math.max(0, score(old, s) - score(next, s)) / gain;
          if (!best || cost < best.cost) best = { old, next, cost };
        }
      }
      if (!best) break;
      out.splice(out.indexOf(best.old), 1); used.delete(groupOf(best.old));
      perGame.set(best.old.detail, (perGame.get(best.old.detail) ?? 1) - 1);
      take(best.next);
    }
    // Without a requested count, drop unnecessary risk once the target is reached.
    if (!s.legs) for (const old of [...out].sort((a, b) => a.prob - b.prob)) {
      if (out.length <= 2 || total() / dec(old.price) < goal) continue;
      if (s.required.includes(old.kind) && out.filter(c => c.kind === old.kind).length === 1) continue;
      if (s.names.some(n => `${old.label} ${old.detail}`.toLowerCase().includes(n))) continue;
      out.splice(out.indexOf(old), 1);
    }
  }
  return out;
}

/** Relax only the historical hit-rate preference; never invent or override explicit markets. */
export function selectLegs<T extends EngineLeg>(pool: T[], spec: AskSpec, target: number | null): { legs: T[]; note: string; spec: AskSpec } {
  let effective = spec;
  let legs = pickLegs(pool, spec, target) as T[];
  let note = "";
  const wanted = spec.legs ?? 4;
  if (legs.length < wanted && spec.minHit !== null) {
    for (const minHit of [Math.max(0, spec.minHit - 20), null]) {
      const relaxed = { ...spec, minHit };
      const next = pickLegs(pool, relaxed, target) as T[];
      if (next.length > legs.length) {
        legs = next; effective = relaxed;
        note = `Relaxed the strict ${spec.minHit}% L5 hit-rate filter to select ${legs.length} legs while keeping your league and market preferences.`;
      }
      if (legs.length >= wanted) break;
    }
  }
  if (spec.legs && legs.length < spec.legs) note += ` Only ${legs.length} distinct compatible legs are available for your requested ${spec.legs}; no unavailable or conflicting bets were added.`;
  return { legs, note, spec: effective };
}

/** American fair reference, not a sportsbook quote. */
export function fairPrice(prob: number): number {
  const p = Math.max(0.01, Math.min(0.99, prob));
  return Math.round(p >= 0.5 ? -100 * p / (1 - p) : 100 * (1 - p) / p);
}

/** An over must finish strictly above the line, including whole-number lines. */
export function liveOverChance(avg: number, share: number, line: number, current: number): number {
  return liveStatChance(avg, share, Math.floor(line - current) + 1);
}

/** Share of regulation left from period/clock (0–1). */
export function remainingShare(league: string, period: number | undefined, clock: string | undefined): number {
  const cfg: Record<string, [number, number]> = { nba: [4, 12], ncaab: [2, 20], nfl: [4, 15], ncaaf: [4, 15], nhl: [3, 20], soccer: [2, 45], mlb: [9, 1] };
  const [periods, mins] = cfg[league] ?? [4, 15];
  if (!period) return 1;
  if (period > periods) return 0.05;
  const [m, sec] = (clock ?? "0:00").split(":").map(Number);
  if (league === "soccer") return Math.max(0, Math.min(1, 1 - ((m || 0) + (sec || 0) / 60) / 90));
  const left = league === "mlb" ? 0.5 : (m || 0) + (sec || 0) / 60;
  return Math.max(0, Math.min(1, ((periods - period) * mins + left) / (periods * mins)));
}

/** P(X >= k) for Poisson mean lambda. */
export function poissonAtLeast(lambda: number, k: number): number {
  if (k <= 0) return 1;
  if (lambda <= 0) return 0;
  let term = Math.exp(-lambda), cdf = term;
  for (let i = 1; i < k; i++) { term *= lambda / i; cdf += term; }
  return Math.max(0, Math.min(1, 1 - cdf));
}

/** Live chance a stat ends at or above `need` more, from per-game average and share of game left. */
export function liveStatChance(avg: number, share: number, need: number): number {
  return poissonAtLeast(avg * share, Math.ceil(need));
}

/** Live win chance for the leader from lead size and time left (normal approx on remaining scoring). */
export function liveWinChance(league: string, lead: number, share: number): number {
  const sd: Record<string, number> = { nba: 13, ncaab: 11, nfl: 13, ncaaf: 15, nhl: 1.6, soccer: 1.4, mlb: 3.5 };
  const sigma = (sd[league] ?? 10) * Math.sqrt(Math.max(share, 0.01));
  const z = lead / sigma;
  return Math.max(0.01, Math.min(0.995, 0.5 * (1 + erf(z / Math.SQRT2))));
}
function erf(x: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return x >= 0 ? y : -y;
}

/** Plain-English summary of how the ask was read and why the legs were chosen. */
export function explain(s: AskSpec, legs: EngineLeg[], target: number | null): string {
  const kinds = [...s.kinds].map((k) => ({ prop: "over/unders", milestone: "milestones", moneyline: "moneylines", spread: "spreads", total: "game totals" })[k]).join(", ");
  const avgL5 = legs.filter((l) => l.l5 != null);
  const parts = [`Read your ask as: ${s.leagues?.map((l) => l.toUpperCase()).join("/") ?? "selected sports"}, ${kinds}${s.ouExceptions.length ? ` (over/under only for ${s.ouExceptions.join(", ")})` : ""}${s.legs ? `, ${s.legs} legs` : ""}${s.minHit ? `, ${s.minHit}%+ L5 hit rate` : ""}${target ? `, target +${target}` : ""}.`];
  if (avgL5.length) parts.push(`Player legs average ${Math.round(avgL5.reduce((t, l) => t + (l.l5 ?? 0), 0) / avgL5.length)}% over the last 5 games, ranked by hit chance from real ESPN logs and FanDuel prices.`);
  if (legs.some((l) => l.kind === "moneyline")) parts.push("Moneylines are the strongest favorites by model and market win chance.");
  if (s.legs && legs.length < s.legs) parts.push(`Only ${legs.length} legs met every rule.`);
  if (target) {
    const decimal = legs.reduce((n, leg) => n * dec(leg.price), 1);
    if (decimal < 1 + target / 100) parts.push(`Target not reached: requested +${target}, available slip ${decimal >= 2 ? '+' + Math.round((decimal - 1) * 100) : Math.round(-100 / (decimal - 1))}. Available compatible bets could not reach your target within the selection limits; this is an alternative, not a match.`);
    else parts.push('Requested odds target reached using available prices; sportsbook same-game pricing may differ.');
  }
  if (legs.some((l) => l.flags?.includes("no-log"))) parts.push("Some milestones use sportsbook-implied chance because recent player logs are unavailable; no historical hit rate is claimed.");
  if (legs.some((l) => l.flags?.includes("questionable"))) parts.push("A questionable player is included; check status before betting.");
  parts.push("Chances are estimates, not guarantees.");
  return parts.join(" ");
}
