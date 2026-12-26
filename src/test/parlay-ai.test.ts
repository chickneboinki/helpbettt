import { describe, expect, it, vi } from "vitest";
import { chooseAiLegs, diversifyParlay, ProviderUnavailable, validateAiLegs } from "@/lib/parlay-ai";
import { parseAsk, type EngineLeg } from "@/lib/parlay-engine";
const spec = parseAsk("2 legs NBA milestones only, no wembanyama");
const leg = (id: string, overrides: Partial<EngineLeg> = {}): EngineLeg => ({ id, league: "nba", kind: "milestone", label: `${id} 10+ points`, detail: id, player: id, market: "point", price: -300, prob: 0.8, l5: 100, l10: 90, ...overrides });
const baseline = [leg("a"), leg("b")];
const pool = [...baseline, leg("c")];
const answer = JSON.stringify({ ids: ["a", "c"] });
describe("bounded parlay AI fallback", () => {
  it('rejects an AI review that worsens an already-unreachable target',()=>{
    const short=leg('short',{price:-2000});
    expect(validateAiLegs('{"ids":["a","short"]}',[...pool,short],spec,5000,baseline)).toBeNull();
  });
  it('avoids recent players across alternate markets for both AI providers and backup', async()=>{
    const available=[...baseline,leg('a-rebounds',{player:'a',market:'rebounds'}),leg('c'),leg('d')];
    const diversified=diversifyParlay(available,spec,null,['a','b'],['A','b']);
    expect(diversified.selection.legs.map(l=>l.player)).toEqual(['c','d']);
    expect(diversified.pool.some(l=>l.player==='a')).toBe(false);
    expect(validateAiLegs('{"ids":["a","c"]}',diversified.pool,spec,null,diversified.selection.legs)).toBeNull();
    const run=vi.fn();
    const result=await chooseAiLegs(diversified.pool,spec,null,diversified.selection.legs,'data',{claim:async()=>false,run});
    expect(result.legs.map(l=>l.player)).toEqual(['c','d']);expect(run).not.toHaveBeenCalled();
  });
  it('discloses limited-slate reuse without losing count or overriding exclusions',()=>{
    const result=diversifyParlay(pool,spec,null,['a','b'],['a','b']);
    expect(result.selection.legs).toHaveLength(2);expect(result.note).toContain('reuse');
    expect(result.selection.legs.some(l=>l.label.includes('Wembanyama'))).toBe(false);
  });
  it('does not weaken history or sacrifice an achievable payout for fresh players',()=>{
    const high=[...baseline,leg('c',{price:-2000}),leg('d',{price:-2000})];
    const result=diversifyParlay(high,spec,70,['a','b'],['a','b']);
    expect(result.selection.legs.map(l=>l.id)).toEqual(['a','b']);
    const strict=parseAsk('2 legs NBA milestones only, 100%+ L5 hit rate');
    const history=diversifyParlay([...baseline,leg('c',{l5:50}),leg('d',{l5:50})],strict,null,['a','b'],['a','b']);
    expect(history.selection.legs.map(l=>l.id)).toEqual(['a','b']);
  });
  it('preserves explicitly requested players even when recently selected',()=>{
    const named={...spec,names:['a 10+']};
    const result=diversifyParlay([...pool,leg('d')],named,null,['a'],['a']);
    expect(result.selection.legs.some(l=>l.id==='a')).toBe(true);
  });
  it("uses Lovable first without spending on OpenRouter", async () => {
    const run = vi.fn().mockResolvedValue(answer);
    const result = await chooseAiLegs(pool, spec, null, baseline, "same data", { claim: async () => true, run });
    expect(result.source).toBe("lovable");
    expect(run.mock.calls).toEqual([["lovable", "same data"]]);
  });
  it("uses the exact same data on OpenRouter after Lovable credit exhaustion", async () => {
    const run = vi.fn().mockRejectedValueOnce(new ProviderUnavailable(true)).mockResolvedValueOnce(answer);
    const result = await chooseAiLegs(pool, spec, null, baseline, "same data", { claim: async () => true, run });
    expect(result.source).toBe("openrouter");
    expect(run.mock.calls).toEqual([["lovable", "same data"], ["openrouter", "same data"]]);
  });
  it("uses the free engine after both providers fail", async () => {
    const run = vi.fn().mockRejectedValue(new ProviderUnavailable(true));
    const result = await chooseAiLegs(pool, spec, null, baseline, "data", { claim: async () => true, run });
    expect(result).toEqual({ legs: baseline, source: "rules" });
    expect(run).toHaveBeenCalledTimes(2);
  });
  it("does not call a provider after its durable budget is exhausted", async () => {
    const run = vi.fn().mockResolvedValue(answer);
    const result = await chooseAiLegs(pool, spec, null, baseline, "data", { claim: async (provider) => provider === "openrouter", run });
    expect(result.source).toBe("openrouter");
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith("openrouter", "data");
  });
  it("spends nothing if budgets cannot be checked", async () => {
    const run = vi.fn();
    const result = await chooseAiLegs(pool, spec, null, baseline, "data", { claim: async () => { throw Error("offline"); }, run });
    expect(result.source).toBe("rules");
    expect(run).not.toHaveBeenCalled();
  });
  it("does not resend an ambiguous or safety-blocked request", async () => {
    const run = vi.fn().mockRejectedValue(new ProviderUnavailable(false));
    const result = await chooseAiLegs(pool, spec, null, baseline, "data", { claim: async () => true, run });
    expect(result.source).toBe("rules");
    expect(run).toHaveBeenCalledTimes(1);
  });
  it("rejects fabricated, excluded, duplicate and conflicting legs", () => {
    expect(validateAiLegs('{"ids":["invented","a"]}', pool, spec, null, baseline)).toBeNull();
    expect(validateAiLegs('{"ids":["a","a"]}', pool, spec, null, baseline)).toBeNull();
    const blocked = leg("bad", { label: "Wembanyama 20+ points" });
    expect(validateAiLegs('{"ids":["a","bad"]}', [...pool, blocked], spec, null, baseline)).toBeNull();
    const conflicting = leg("other", { player: "a" });
    expect(validateAiLegs('{"ids":["a","other"]}', [...pool, conflicting], spec, null, baseline)).toBeNull();
  });
  it("preserves count, leagues, market rules and achievable payout", () => {
    expect(validateAiLegs('{"ids":["a"]}', pool, spec, null, baseline)).toBeNull();
    const nfl = leg("nfl", { league: "nfl" });
    const ml = leg("ml", { kind: "moneyline" });
    expect(validateAiLegs('{"ids":["a","nfl"]}', [...pool, nfl], spec, null, baseline)).toBeNull();
    expect(validateAiLegs('{"ids":["a","ml"]}', [...pool, ml], spec, null, baseline)).toBeNull();
    const short = leg("short", { price: -2000 });
    expect(validateAiLegs('{"ids":["a","short"]}', [...pool, short], spec, 70, baseline)).toBeNull();
  });
  it("uses free backup after invalid output without another paid call", async () => {
    const run = vi.fn().mockResolvedValue('{"ids":["invented"]}');
    const result = await chooseAiLegs(pool, spec, null, baseline, "data", { claim: async () => true, run });
    expect(result.source).toBe("rules");
    expect(run).toHaveBeenCalledTimes(1);
  });
});
