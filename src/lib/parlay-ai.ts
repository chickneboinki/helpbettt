import { fits, selectLegs, type AskSpec, type EngineLeg } from "./parlay-engine";

export type ParlayProvider = "lovable" | "openrouter";
export class ProviderUnavailable extends Error {
  constructor(public readonly canFallback: boolean) { super("AI provider unavailable"); }
}
export type AiDependencies = {
  claim: (provider: ParlayProvider) => Promise<boolean>;
  run: (provider: ParlayProvider, input: string) => Promise<string>;
};

/** Prefer unused players without relaxing history or losing count, required kinds or achievable payout. */
export function diversifyParlay<T extends EngineLeg>(pool: T[], spec: AskSpec, target: number | null, recentIds: string[], recentPlayers: string[]) {
  const baseline = selectLegs(pool, spec, target);
  const players = new Set(recentPlayers.map((name) => name.toLowerCase()));
  const ids = new Set(recentIds);
  const repeated = (leg: T) => ids.has(leg.id) || (!!leg.player && players.has(leg.player.toLowerCase()));
  const named = (leg: T) => spec.names.some((name) => `${leg.label} ${leg.detail}`.toLowerCase().includes(name));
  const freshPool = pool.filter((leg) => !repeated(leg) || named(leg));
  const fresh = selectLegs(freshPool, baseline.spec, target);
  const payout = (legs: T[]) => legs.reduce((n, l) => n * (l.price > 0 ? 1 + l.price / 100 : 1 + 100 / -l.price), 1);
  const goal = target ? 1 + target / 100 : 0;
  const usable = fresh.legs.length === baseline.legs.length && fresh.spec.minHit === baseline.spec.minHit &&
    spec.required.every((kind) => fresh.legs.some((leg) => leg.kind === kind)) &&
    (!goal || payout(baseline.legs) < goal || payout(fresh.legs) >= goal);
  const selection = usable ? { ...fresh, note: baseline.note } : baseline;
  const overlap = selection.legs.filter(repeated).length;
  return { selection, pool: usable ? freshPool : pool, note: recentIds.length || recentPlayers.length ?
    overlap ? ` ${overlap} selections reuse recent players/bets to preserve your requested picks, count, history or payout; slips share risk.` : ' Different players/bets from your recent chat slips selected.' : '' };
}

/** Model output may only nominate known, compatible IDs; the rules engine stays authoritative. */
export function validateAiLegs<T extends EngineLeg>(text: string, pool: T[], spec: AskSpec, target: number | null, baseline: T[]): T[] | null {
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || !("ids" in parsed) || !Array.isArray(parsed.ids)) return null;
    const ids: unknown[] = parsed.ids;
    if (!ids.length || ids.length > 25 || ids.some((id) => typeof id !== "string") || new Set(ids).size !== ids.length) return null;
    const byId = new Map(pool.map((leg) => [leg.id, leg]));
    const suggested: T[] = [];
    for (const id of ids) {
      if (typeof id !== "string") return null;
      const leg = byId.get(id);
      if (!leg || !fits(leg, spec)) return null;
      suggested.push(leg);
    }
    const checked = selectLegs(suggested, spec, target).legs;
    if (checked.length !== suggested.length || checked.length !== baseline.length) return null;
    if (spec.required.some((kind) => !checked.some((leg) => leg.kind === kind))) return null;
    const decimal = (legs: T[]) => legs.reduce((total, leg) => total * (leg.price > 0 ? 1 + leg.price / 100 : 1 + 100 / -leg.price), 1);
    if (target && decimal(baseline) >= 1 + target / 100 && decimal(checked) < 1 + target / 100) return null;
    return checked;
  } catch { return null; }
}

export async function chooseAiLegs<T extends EngineLeg>(pool: T[], spec: AskSpec, target: number | null, baseline: T[], input: string, deps: AiDependencies): Promise<{ legs: T[]; source: ParlayProvider | "rules" }> {
  for (const provider of ["lovable", "openrouter"] as const) {
    if (!await deps.claim(provider).catch(() => false)) continue;
    try {
      const text = await deps.run(provider, input);
      const checked = validateAiLegs(text, pool, spec, target, baseline);
      // Invalid or refused output is not a reason to pay another provider.
      return checked ? { legs: checked, source: provider } : { legs: baseline, source: "rules" };
    } catch (error) {
      // Never replay ambiguous/billed requests or bypass a provider's safety denial.
      if (!(error instanceof ProviderUnavailable) || !error.canFallback) break;
    }
  }
  return { legs: baseline, source: "rules" };
}
