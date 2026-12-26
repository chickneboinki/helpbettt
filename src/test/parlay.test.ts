import { beforeEach, describe, expect, it, vi } from "vitest";
import { parlayChance, parlayPayout } from "@/lib/parlay";

describe("parlay math", () => {
  it("$10 on two -110 legs pays about $36.45", () => {
    expect(parlayPayout(10, [-110, -110])).toBeCloseTo(36.45, 1);
  });
  it("$10 on one +200 leg pays $30", () => {
    expect(parlayPayout(10, [200])).toBe(30);
  });
  it("hit chance multiplies leg chances", () => {
    expect(parlayChance([0.5, 0.5])).toBe(0.25);
  });
});

import { buildParlay, targetOdds } from "@/lib/parlay.server";
describe("targetOdds", () => {
  it.each(['make the payout 250', 'payout $250', '$250 payout', 'payout of 250', 'payout: 250'])('reads %s as $250 total, not profit', ask => expect(targetOdds(ask, 10)).toBe(2400));
  it.each(['5000+ odds', '5,000+ odds', '+5000 odds', 'odds 5000', '5000 odds'])('reads %s as +5000', ask => expect(targetOdds(ask, 10)).toBe(5000));
  it('keeps profit separate from total payout', () => expect(targetOdds('bet 10 win 250', 10)).toBe(2500));
  it('keeps win +250 as profit rather than explicit odds', () => expect(targetOdds('bet 10 win +250',10)).toBe(2500));
  it('does not turn an odds request into a milestones-only filter', () => expect([...parseAsk('NBA 5000+ odds').kinds]).toContain('moneyline'));
  it("reads 'bet 10 win +of 100' as +1000", () => expect(targetOdds("bet 10 win +of 100", 10)).toBe(1000));
  it("reads explicit +1500", () => expect(targetOdds("8 legs at +1500", 10)).toBe(1500));
  it("is null without a target", () => expect(targetOdds("safe 6 leg parlay", 10)).toBeNull());
});

import { explain, fairPrice, fits, liveOverChance, liveStatChance, liveWinChance, parseAsk, remainingShare, selectLegs, type EngineLeg } from "@/lib/parlay-engine";
import { impliedProb } from "@/lib/odds-math";

const feeds = vi.hoisted(() => ({ games: vi.fn(), props: vi.fn(), board: vi.fn(), logs: vi.fn(), box: vi.fn() }));
vi.mock("@/lib/odds.server", () => ({ loadGames: feeds.games, espnGames: feeds.board }));
vi.mock("@/lib/stats.server", () => ({ loadProps: feeds.props, loadPlayerLog: feeds.logs, loadInjuries: async () => [], withModel: (_league: string, games: unknown) => games }));
vi.mock("@/lib/parlay-context.server", () => ({ loadParlayContext: async () => new Map() }));
vi.mock("@/lib/live.server", () => ({ loadBoxValues: feeds.box }));

const leg = (i: number, overrides: Partial<EngineLeg> = {}): EngineLeg => ({ id: `leg${i}`, league: "nba", kind: "milestone", label: `Player ${i} 10+ points`, player: `Player ${i}`, market: "point", detail: `Game ${i}`, price: -300, prob: 0.75, l5: 60, ...overrides });

describe("credit-free prompt rules", () => {
  it('reaches +5000 without a requested count by upgrading compatible real rungs', () => {
    const available = Array.from({length: 4}, (_, i) => [leg(i, {price: -1600, l5:100}), leg(i + 10, {player: `Player ${i}`, detail: `Game ${i}`, price: 200, prob:0.7, l5:100})]).flat();
    const spec = parseAsk('NBA milestones only 5000+ odds 100% L5');
    const result = selectLegs(available, spec, 5000);
    expect(parlayPayout(10, result.legs.map(l=>l.price))).toBeGreaterThanOrEqual(510);
    expect(new Set(result.legs.map(l=>l.player)).size).toBe(result.legs.length);
    expect(result.legs.every(l=>l.l5===100)).toBe(true);
  });
  it('keeps an exact requested count when reaching a payout target', () => {
    const available = Array.from({length: 3}, (_,i)=>[leg(i,{price:-1600}),leg(i+10,{player:`Player ${i}`,detail:`Game ${i}`,price:200,prob:0.7})]).flat();
    const result = selectLegs(available,parseAsk('3 legs NBA milestones payout 250'),2400);
    expect(result.legs).toHaveLength(3);
    expect(parlayPayout(10,result.legs.map(l=>l.price))).toBeGreaterThanOrEqual(250);
  });
  it('checks every replacement instead of stopping at an irreplaceable shortest leg',()=>{
    const available=[leg(0,{price:-2000}),leg(1,{price:-1000}),leg(2,{price:300,player:'Player 1',detail:'Game 1'})];
    const result=selectLegs(available,parseAsk('2 legs NBA milestones'),300);
    expect(parlayPayout(10,result.legs.map(l=>l.price))).toBeGreaterThanOrEqual(40);
  });
  it('labels an unreachable target without inventing bets or violating exclusions',()=>{
    const spec=parseAsk('NBA milestones only no Alice 5000+ odds');
    const result=selectLegs([leg(0),leg(1,{label:'Alice 10+ points',price:10000}),leg(2,{league:'nfl',price:10000})],spec,5000);
    expect(result.legs.map(l=>l.id)).toEqual(['leg0']);
    expect(explain(spec,result.legs,5000)).toContain('Target not reached');
  });
  it("reads the reported prompt as six NBA milestones plus spreads, not moneylines or over/unders", () => {
    const spec = parseAsk("All NBA, no over or under, milestones, game lines for sure, 6 legs No moneylines");
    expect(spec.leagues).toEqual(["nba"]);
    expect(spec.legs).toBe(6);
    expect(spec.minHit).toBeNull();
    expect([...spec.kinds].sort()).toEqual(["milestone", "spread"]);
    expect(spec.required).toEqual(["spread"]);
    const pool = [leg(0, { kind: "spread", player: "Team" }), ...Array.from({ length: 5 }, (_, i) => leg(i + 1))];
    expect(selectLegs(pool, spec, null).legs).toHaveLength(6);
  });
  it("allows spreads and totals for game lines without moneylines", () => {
    expect([...parseAsk("NBA game lines no moneylines").kinds].sort()).toEqual(["spread", "total"]);
  });
  it("only explicit high-hit requests apply a threshold", () => {
    for (const ask of ["milestones for sure", "sure game lines", "safe 6 legs", "likely winners"]) expect(parseAsk(ask).minHit).toBeNull();
    for (const ask of ["80%+ milestones", "locks only", "high hit rate"]) expect(parseAsk(ask).minHit).toBe(80);
  });
  it("does not treat missing milestone logs as zero", () => {
    expect(fits(leg(1, { l5: null }), parseAsk("NBA milestones 80%+"))).toBe(true);
    expect(fits(leg(1), parseAsk("NBA milestones 80%+"))).toBe(false);
  });
  it("fills six legs by softening hit rate and reports relaxation", () => {
    const result = selectLegs(Array.from({ length: 6 }, (_, i) => leg(i)), parseAsk("NBA milestones 80%+ 6 legs"), null);
    expect(result.legs).toHaveLength(6);
    expect(result.spec.minHit).toBe(60);
    expect(result.note).toContain("Relaxed");
  });
  it("never overrides league, market or named exclusions to pad a slip", () => {
    const spec = parseAsk("NBA milestones only 80%+ 6 legs avoid Alice");
    const result = selectLegs([leg(0), leg(1, { league: "nfl" }), leg(2, { kind: "moneyline" }), leg(3, { label: "Alice 10+ points" })], spec, null);
    expect(result.legs.map((l) => l.id)).toEqual(["leg0"]);
    expect(result.note).toContain("Only 1 distinct compatible");
  });
  it("does not duplicate a player/stat to meet a requested count", () => {
    const pool = [leg(0), leg(1, { player: "Player 0" })];
    expect(selectLegs(pool, parseAsk("NBA milestones 6 legs"), null).legs).toHaveLength(1);
  });
});

describe("live estimates", () => {
  it("uses remaining NBA clock and soccer elapsed clock", () => {
    expect(remainingShare("nba", 4, "6:00")).toBe(0.125);
    expect(remainingShare("soccer", 2, "75:00")).toBeCloseTo(1 / 6);
  });
  it("reduces stat chances as the clock runs out and rewards a late lead", () => {
    expect(liveStatChance(24, 0.125, 10)).toBeLessThan(liveStatChance(24, 0.5, 10));
    expect(liveWinChance("nba", 10, 0.125)).toBeGreaterThan(liveWinChance("nba", 10, 0.5));
  });
  it("prices probabilities fairly without reusing stale sportsbook odds", () => {
    expect(fairPrice(0.75)).toBe(-300);
    expect(fairPrice(0.25)).toBe(300);
    expect(impliedProb(fairPrice(0.75))).toBeCloseTo(0.75);
  });
  it("counts an over strictly above the line, not at the line", () => {
    expect(liveOverChance(24, 0.25, 20.5, 20)).toBeCloseTo(liveStatChance(24, 0.25, 1));
    expect(liveOverChance(24, 0.25, 20, 20)).toBeCloseTo(liveStatChance(24, 0.25, 1));
  });
});

const game = () => ({ id: "g1", espnId: "e1", league: "nba", away: { name: "Away", abbr: "AW" }, home: { name: "Home", abbr: "HM" }, commence: "2099-01-01T00:00:00Z", status: { state: "pre", period: 4, clock: "6:00", detail: "Q4 6:00", homeScore: 100, awayScore: 90 }, lines: [{ spread: { home: { price: -110, point: -4.5 }, away: { price: -110, point: 4.5 } }, total: { over: { price: -110, point: 210.5 }, under: { price: -110, point: 210.5 } } }] });
const prop = () => ({ id: "p1", league: "nba", player: "Example Player", market: "points", marketKey: "player_points", home: "Home", away: "Away", team: "Home", matchup: "AW @ HM", commence: "2099-01-01T00:00:00Z", line: 20.5, books: [{ over: -110, under: -110 }], alts: [{ line: 10, price: -300 }, { line: 15, price: -200 }, { line: 20, price: 100 }, { line: 25, price: 200 }], history: [] });

beforeEach(() => {
  const g = game();
  feeds.games.mockResolvedValue({ games: [g], live: true });
  feeds.board.mockResolvedValue([g]);
  feeds.props.mockResolvedValue({ props: [prop()] });
  feeds.logs.mockResolvedValue(null);
  feeds.box.mockResolvedValue(new Map([["Example Player", { PTS: 10 }]]));
});

describe("candidate integration without provider requests", () => {
  it('honors payout 250 through the chat server selection path',async()=>{
    feeds.props.mockResolvedValue({props:Array.from({length:3},(_,i)=>({...prop(),id:`p${i}`,player:`Example Player ${i}`,matchup:`Game ${i}`,alts:[{line:10,price:-1600},{line:20,price:200}]}))});
    const result=await buildParlay(['nba'],'2099-01-01','NBA milestones only payout 250',10);
    expect(result.payout).toBeGreaterThanOrEqual(250);
    expect(result.note).toContain('target reached');
  });
  it("keeps spreads even when the game has no moneyline prices", async () => {
    const result = await buildParlay(["nba"], "2099-01-01", "NBA game lines no moneylines 1 leg", 10);
    expect(result.legs).toHaveLength(1);
    expect(result.legs[0]?.kind).toBe("spread");
  });
  it("keeps milestone rungs without logs and discloses missing history", async () => {
    const result = await buildParlay(["nba"], "2099-01-01", "NBA milestones 80%+ 1 leg", 10);
    expect(result.legs[0]?.label).toContain("10+");
    expect(result.legs[0]?.l5).toBeNull();
    expect(result.note).toContain("logs are unavailable");
  });
  it("does not drop lower-hit real rungs before hit-rate relaxation", async () => {
    feeds.logs.mockResolvedValue({ games: Array.from({ length: 5 }, () => ({ value: 0, date: "2026-12-01", opp: "AW" })) });
    const result = await buildParlay(["nba"], "2099-01-01", "NBA milestones 80%+ 1 leg", 10);
    expect(result.legs[0]?.label).toContain("10+");
    expect(result.legs[0]?.l5).toBe(0);
    expect(result.note).toContain("Relaxed");
  });
  it("uses box stats and clock for live milestone fair prices", async () => {
    const g = game(); g.status.state = "in";
    feeds.board.mockResolvedValue([g]);
    feeds.logs.mockResolvedValue({ games: Array.from({ length: 5 }, () => ({ value: 24 })) });
    feeds.props.mockResolvedValue({ props: [{ ...prop(), alts: [{ line: 12, price: -110 }] }] });
    const result = await buildParlay(["nba"], "2099-01-01", "live NBA milestones 1 leg", 10);
    const p = liveStatChance(24, 0.125, 2);
    expect(result.legs[0]?.prob).toBeCloseTo(p);
    expect(result.legs[0]?.price).toBe(fairPrice(p));
    expect(result.note).toContain("not executable live quotes");
  });
  it("does not assume missing live scores are zero", async () => {
    feeds.board.mockResolvedValue([{ ...game(), status: { state: "in", period: 4, clock: "6:00", detail: "Q4" } }]);
    const result = await buildParlay(["nba"], "2099-01-01", "live NBA 1 leg", 10);
    expect(result.legs).toHaveLength(0);
  });
});
