import type { EngineLeg, Kind } from './parlay-engine';
import { parlayAmerican, parlayChance, parlayPayout } from './parlay';
import type { ParlayResult } from './parlay.server';

export type DailyLeg = EngineLeg & { startsAt?: string; cushion?: number; sampleSize?: number; homeFavorite?: boolean };
export type BoardFilters = { sports: string[]; kinds: Kind[]; side: 'Both' | 'Over' | 'Under'; legs: number; minHit: number; stake: number; profit: number; homeOnly: boolean; exclude: string; cushioned: boolean };
export type DailyCard = ParlayResult & { id: string; tier: string; targetProfit: number; targetMet: boolean; startsAt: string; overlap: number };
export const DEFAULT_FILTERS: BoardFilters = { sports: [], kinds: ['milestone', 'prop', 'moneyline'], side: 'Both', legs: 0, minHit: 80, stake: 10, profit: 50, homeOnly: false, exclude: '', cushioned: false };
export function eligibleDailyLegs(pool: DailyLeg[], filters: BoardFilters, now: number): DailyLeg[] {
  const exclusions = filters.exclude.toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
  return pool.filter((l) => {
    if (!l.startsAt || Date.parse(l.startsAt) <= now || !Number.isFinite(l.price) || l.price === 0 || !Number.isFinite(l.prob)) return false;
    if (filters.sports.length && !filters.sports.includes(l.league)) return false;
    if (!filters.kinds.includes(l.kind)) return false;
    if (l.flags?.some((f) => ['questionable', 'out', 'injured'].includes(f))) return false;
    if (exclusions.some((s) => `${l.player ?? ''} ${l.label}`.toLowerCase().includes(s))) return false;
    if (filters.homeOnly && l.kind === 'moneyline' && !l.homeFavorite) return false;
    if (filters.side !== 'Both' && (l.kind === 'prop' || l.kind === 'total') && l.side !== filters.side) return false;
    if (l.kind === 'prop' || l.kind === 'milestone') {
      if (filters.minHit && (l.l5 == null || l.l10 == null || l.l5 < filters.minHit || l.l10 < filters.minHit || (l.sampleSize ?? 0) < 10)) return false;
      if (filters.cushioned && ((l.cushion ?? -1) <= 0 || (l.sampleSize ?? 0) < 10)) return false;
    }
    return true;
  });
}
const identity = (l: DailyLeg) => l.player ? `player:${l.player.toLowerCase()}` : `game:${l.league}:${l.detail}`;
const decimal = (l: DailyLeg) => l.price > 0 ? 1 + l.price / 100 : 1 + 100 / -l.price;
export function generateDailyCards(pool: DailyLeg[], filters: BoardFilters, mixed: boolean, custom: boolean, now: number = Date.now()): DailyCard[] {
  const eligible = eligibleDailyLegs(pool, filters, now);
  const used = new Map<string, number>();
  const signatures = new Set<string>();
  const cards: DailyCard[] = [];
  const recipes = custom ? [{ tier: 'Custom', profit: filters.profit, minProb: 0 }] : [
    { tier: 'Lower payout', profit: 25, minProb: .78 }, { tier: 'Balanced', profit: 50, minProb: .73 },
    { tier: 'Higher payout', profit: 100, minProb: .68 }, { tier: 'Longshot', profit: 300, minProb: .60 },
    { tier: 'Big longshot', profit: 1000, minProb: .55 },
  ];
  for (const recipe of recipes) for (let variant = 0; variant < (custom ? 80 : 20); variant++) {
    if (cards.filter((c) => c.tier === recipe.tier).length >= (custom ? 20 : 4)) break;
    const rotation = new Map(eligible.map((l, i) => [l.id, (i + variant * 7) % Math.max(1, eligible.length)]));
    const ranked = eligible.filter((l) => l.prob >= recipe.minProb).sort((a, b) => {
      const rank = (l: DailyLeg) => l.prob + Math.min(.04, Math.max(0, l.cushion ?? 0) * .003) + (l.homeFavorite ? .01 : 0) - (used.get(identity(l)) ?? 0) * .035;
      return rank(b) - rank(a) || (rotation.get(a.id) ?? 0) - (rotation.get(b.id) ?? 0) || a.id.localeCompare(b.id);
    });
    const chosen: DailyLeg[] = [];
    const identities = new Set<string>();
    const perGame = new Map<string, number>();
    const maxLegs = filters.legs || (recipe.profit <= 50 ? 8 : 25);
    const compatible = (l: DailyLeg) => !identities.has(identity(l)) && (perGame.get(`${l.league}:${l.detail}`) ?? 0) < 3;
    const add = (l: DailyLeg) => { chosen.push(l); identities.add(identity(l)); const game = `${l.league}:${l.detail}`; perGame.set(game, (perGame.get(game) ?? 0) + 1); };
    if (mixed) {
      const leagues = [...new Set(ranked.map((l) => l.league))];
      for (const league of leagues.slice(0, 2)) { const leg = ranked.find((l) => l.league === league && compatible(l)); if (leg) add(leg); }
      if (new Set(chosen.map((l) => l.league)).size < 2) continue;
    }
    for (const leg of ranked) {
      if (chosen.length >= maxLegs) break;
      if (!filters.legs && chosen.length >= 2 && parlayPayout(filters.stake, chosen.map((l) => l.price)) >= filters.stake + recipe.profit) break;
      if (compatible(leg)) add(leg);
    }
    if (chosen.length < 2 || (filters.legs && chosen.length !== filters.legs)) continue;
    // Upgrade only real available rungs when floors alone miss the payout target.
    // Prefer the smallest probability cost per added payout; never override filters.
    for (let step = 0; step < 25 && parlayPayout(filters.stake, chosen.map((l) => l.price)) < filters.stake + recipe.profit; step++) {
      let best: { index: number; leg: DailyLeg; cost: number } | undefined;
      for (let index = 0; index < chosen.length; index++) {
        const old = chosen[index]!;
        for (const candidate of ranked) {
          if (candidate.id === old.id || decimal(candidate) <= decimal(old)) continue;
          const others = chosen.filter((_, i) => i !== index);
          if (others.some((l) => identity(l) === identity(candidate))) continue;
          if (others.filter((l) => l.league === candidate.league && l.detail === candidate.detail).length >= 3) continue;
          if (mixed && new Set([...others.map((l) => l.league), candidate.league]).size < 2) continue;
          const gain = Math.log(decimal(candidate) / decimal(old));
          const cost = Math.max(0, old.prob - candidate.prob) / gain + (used.get(identity(candidate)) ?? 0) * .02;
          if (!best || cost < best.cost || (cost === best.cost && candidate.id < best.leg.id)) best = { index, leg: candidate, cost };
        }
      }
      if (!best) break;
      chosen[best.index] = best.leg;
    }
    // Remove unnecessary legs while retaining the target and mixed-sport requirement.
    if (!filters.legs) for (const leg of [...chosen].sort((a,b) => a.prob - b.prob)) {
      const remaining = chosen.filter((l) => l !== leg);
      if (remaining.length >= 2 && (!mixed || new Set(remaining.map((l) => l.league)).size >= 2) && remaining.reduce((n,l) => n * decimal(l), filters.stake) >= filters.stake + recipe.profit) chosen.splice(chosen.indexOf(leg),1);
    }
    let signature = chosen.map((l) => l.id).sort().join('|');
    // A stable ranking can converge on the same slip. Try one real compatible
    // replacement instead of repeatedly returning that identical combination.
    if (signatures.has(signature)) {
      const metTarget = parlayPayout(filters.stake, chosen.map((l) => l.price)) >= filters.stake + recipe.profit;
      let replacement: { index: number; leg: DailyLeg; signature: string; cost: number } | undefined;
      for (let index = 0; index < chosen.length; index++) {
        const old = chosen[index]!;
        const others = chosen.filter((_, i) => i !== index);
        for (const candidate of ranked) {
          if (others.some((l) => identity(l) === identity(candidate))) continue;
          if (others.filter((l) => l.league === candidate.league && l.detail === candidate.detail).length >= 3) continue;
          const alternative = [...others, candidate];
          if (mixed && new Set(alternative.map((l) => l.league)).size < 2) continue;
          if (metTarget && parlayPayout(filters.stake, alternative.map((l) => l.price)) < filters.stake + recipe.profit) continue;
          const next = alternative.map((l) => l.id).sort().join('|');
          if (signatures.has(next)) continue;
          const cost = old.prob - candidate.prob + (used.get(identity(candidate)) ?? 0) * .035;
          if (!replacement || cost < replacement.cost) replacement = { index, leg: candidate, signature: next, cost };
        }
      }
      if (replacement) { chosen[replacement.index] = replacement.leg; signature = replacement.signature; }
    }
    if (signatures.has(signature)) continue;
    signatures.add(signature);
    const overlap = chosen.filter((l) => (used.get(identity(l)) ?? 0) > 0).length;
    chosen.forEach((l) => used.set(identity(l), (used.get(identity(l)) ?? 0) + 1));
    const legs = chosen.map((l) => ({ id:l.id,league:l.league,kind:l.kind,label:l.label,detail:l.detail,price:l.price,prob:l.prob,l5:l.l5 ?? null,l10:l.l10 ?? null }));
    const payout = parlayPayout(filters.stake, legs.map((l) => l.price));
    cards.push({ id: `${recipe.tier}-${variant}-${cards.length}`, tier:recipe.tier, targetProfit:recipe.profit, targetMet:payout >= filters.stake + recipe.profit,
      startsAt:chosen.map((l) => l.startsAt!).sort()[0]!, overlap, source:'rules', legs, stake:filters.stake,payout,odds:parlayAmerican(legs.map((l)=>l.price)),chance:parlayChance(legs.map((l)=>l.prob)),
      note:`Free rules selection. ${payout < filters.stake + recipe.profit ? 'Target unavailable under these filters; closest available slip shown. ' : ''}Payout is a combined-price estimate, not a sportsbook quote. Same-game pricing and correlation can change it. Recent hit rates are historical, not win guarantees.` });
  }
  return cards;
}
