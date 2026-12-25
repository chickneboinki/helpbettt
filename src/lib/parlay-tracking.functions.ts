import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
const league=z.enum(['nba','nfl','nhl','mlb','ncaaf','ncaab','soccer']);
const day=z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const filters=z.object({sports:z.array(league).max(7),kinds:z.array(z.enum(['prop','milestone','moneyline','spread','total'])).max(5),side:z.enum(['Both','Over','Under']),legs:z.number().int().min(0).max(25),minHit:z.number().min(0).max(100),stake:z.number().min(1).max(10000),profit:z.number().min(1).max(100000),homeOnly:z.boolean(),exclude:z.string().max(500),cushioned:z.boolean()});
export const getSavedDailyBoard=createServerFn({method:'GET'})
  .inputValidator((input)=>z.object({sports:z.array(league).min(1).max(7),day,filters,mixed:z.boolean(),custom:z.boolean()}).parse(input))
  .handler(async({data})=>{const {savedDailyBoard}=await import('./parlay-tracking.server');return savedDailyBoard([...new Set(data.sports)],data.day,data.filters,data.mixed,data.custom);});
const leg=z.object({id:z.string().max(200),league,kind:z.enum(['prop','milestone','moneyline','spread','total']),label:z.string().max(300),detail:z.string().max(300),price:z.number(),prob:z.number(),player:z.string().max(150).optional(),gameHome:z.string().max(150).optional(),gameAway:z.string().max(150).optional(),gameId:z.string().max(150).optional(),marketKey:z.string().max(100).optional(),line:z.number().optional(),teamSide:z.enum(['home','away']).optional(),side:z.enum(['Over','Under']).optional()});
export const getTrackedSportsLive=createServerFn({method:'POST'})
  .inputValidator((input)=>z.object({league,day,legs:z.array(leg).max(500)}).parse(input))
  .handler(async({data})=>{const {trackedSportsLive}=await import('./parlay-tracking.server');return trackedSportsLive(data.league,data.day,data.legs.map(l=>({id:l.id,league:l.league,kind:l.kind,label:l.label,detail:l.detail,price:l.price,prob:l.prob,...(l.player?{player:l.player}:{}),...(l.gameHome?{gameHome:l.gameHome}:{}),...(l.gameAway?{gameAway:l.gameAway}:{}),...(l.gameId?{gameId:l.gameId}:{}),...(l.marketKey?{marketKey:l.marketKey}:{}),...(l.line==null?{}:{line:l.line}),...(l.teamSide?{teamSide:l.teamSide}:{}),...(l.side?{side:l.side}:{})})));});
