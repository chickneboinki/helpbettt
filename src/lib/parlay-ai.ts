import { fits, selectLegs, type AskSpec, type EngineLeg } from "./parlay-engine";

export type ParlayProvider = "lovable" | "openrouter";
export class ProviderUnavailable extends Error {
  constructor(public readonly canFallback: boolean) { super("AI provider unavailable"); }
}
export type AiDependencies = {
  claim: (provider: ParlayProvider) => Promise<boolean>;
  run: (provider: ParlayProvider, input: string) => Promise<string>;
};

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
