import { describe,it,expect } from 'vitest';
import { DEFAULT_FILTERS,eligibleDailyLegs,generateDailyCards,type DailyLeg } from '@/lib/daily-parlays';
const now = Date.parse('2026-12-25T12:00:00Z');
const leg = (i:number,extra:Partial<DailyLeg>={}):DailyLeg=>({id:`leg-${i}`,label:`Player ${i} 10+ Points`,player:`Player ${i}`,league:i%2?'nba':'nfl',kind:'milestone',detail:`Game ${i}`,price:-200,prob:.85,l5:100,l10:100,sampleSize:10,cushion:3,startsAt:'2026-12-25T23:00:00Z',...extra});
const pool=Array.from({length:40},(_,i)=>leg(i));
describe('daily credit-free parlay board',()=>{
  it('excludes started games even when cached',()=>expect(eligibleDailyLegs([leg(0,{startsAt:'2026-12-25T11:00:00Z'}),leg(1)],DEFAULT_FILTERS,now).map(l=>l.id)).toEqual(['leg-1']));
  it('keeps sport, type, side and named exclusions strict',()=>{
    const filters={...DEFAULT_FILTERS,sports:['nba'],kinds:['prop' as const],side:'Under' as const,exclude:'Player 3'};
    expect(eligibleDailyLegs([leg(1,{kind:'prop',side:'Under'}),leg(3,{kind:'prop',side:'Under'}),leg(5,{kind:'prop',side:'Over'}),leg(2,{kind:'prop',side:'Under'}),leg(7)],filters,now).map(l=>l.id)).toEqual(['leg-1']);
  });
  it('does not silently relax history or treat missing history as verified',()=>expect(eligibleDailyLegs([leg(0,{l10:70}),leg(1,{l5:null,l10:null}),leg(2,{sampleSize:5}),leg(3)],DEFAULT_FILTERS,now).map(l=>l.id)).toEqual(['leg-3']));
  it('requires positive cushion across ten games when requested',()=>expect(eligibleDailyLegs([leg(0,{cushion:0}),leg(1,{cushion:-2}),leg(2)],{...DEFAULT_FILTERS,cushioned:true},now).map(l=>l.id)).toEqual(['leg-2']));
  it('filters unavailable players and supports home favorite moneylines',()=>expect(eligibleDailyLegs([leg(0,{flags:['questionable']}),leg(1,{kind:'moneyline',homeFavorite:false}),leg(2,{kind:'moneyline',homeFavorite:true})],{...DEFAULT_FILTERS,homeOnly:true},now).map(l=>l.id)).toEqual(['leg-2']));
  it('generates many distinct payout tiers without repeating a player within a slip',()=>{
    const cards=generateDailyCards(pool,DEFAULT_FILTERS,false,false,now);
    expect(cards).toHaveLength(20);
    expect(new Set(cards.map(c=>c.legs.map(l=>l.id).sort().join('|'))).size).toBe(20);
    expect(new Set(cards.map(c=>c.tier)).size).toBe(5);
    for(const card of cards) {expect(new Set(card.legs.map(l=>l.id)).size).toBe(card.legs.length);expect(card.source).toBe('rules');expect(card.stake).toBe(10);}
    expect(cards[0]!.legs.map(l=>l.id).some(id=>cards[1]!.legs.some(l=>l.id===id))).toBe(false);
  });
  it('mixed cards contain at least two sports and never fake a mixed card',()=>{
    const cards=generateDailyCards(pool,DEFAULT_FILTERS,true,false,now);
    expect(cards).toHaveLength(20);for(const c of cards)expect(new Set(c.legs.map(l=>l.league)).size).toBeGreaterThanOrEqual(2);
    expect(generateDailyCards(pool.filter(l=>l.league==='nba'),DEFAULT_FILTERS,true,false,now)).toEqual([]);
  });
  it('honors exact custom leg counts or returns no slip',()=>{
    const cards=generateDailyCards(pool,{...DEFAULT_FILTERS,legs:4},false,true,now);
    expect(cards).toHaveLength(20);for(const c of cards)expect(c.legs).toHaveLength(4);
    expect(generateDailyCards(pool.slice(0,2),{...DEFAULT_FILTERS,legs:4},false,true,now)).toEqual([]);
  });
  it('generates twenty single-sport slips without other sports leaking in',()=>{
    const cards=generateDailyCards(pool.map(l=>({...l,league:'nba'})),{...DEFAULT_FILTERS,sports:['nba']},false,false,now);
    expect(cards).toHaveLength(20);for(const c of cards)expect(c.legs.every(l=>l.league==='nba')).toBe(true);
  });
  it('finds unique alternatives when unequal probabilities converge on one ranking',()=>{
    const varied=pool.map((l,i)=>({...l,prob:.9-i*.001}));
    const cards=generateDailyCards(varied,DEFAULT_FILTERS,false,false,now);
    expect(cards).toHaveLength(20);expect(new Set(cards.map(c=>c.legs.map(l=>l.id).sort().join('|'))).size).toBe(20);
  });
  it('uses real higher rungs to meet a payout when available',()=>{
    const rungs=[leg(0,{price:-1600}),leg(1,{price:-1600}),leg(0,{id:'upgrade-0',price:-110}),leg(1,{id:'upgrade-1',price:-110})];
    const cards=generateDailyCards(rungs,{...DEFAULT_FILTERS,profit:25,legs:2},false,true,now);
    expect(cards[0]!.targetMet).toBe(true);expect(cards[0]!.payout).toBeGreaterThanOrEqual(35);
  });
  it('labels an unavailable payout instead of inventing legs',()=>{
    const cards=generateDailyCards(pool.slice(0,2),{...DEFAULT_FILTERS,profit:1000},false,true,now);
    expect(cards).toHaveLength(1);expect(cards[0]!.targetMet).toBe(false);expect(cards[0]!.legs).toHaveLength(2);
  });
});
