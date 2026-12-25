import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/integrations/supabase/types';
import type { DailyCard, BoardFilters } from './daily-parlays';
import { generateDailyCards } from './daily-parlays';
import { dailyPool } from './daily-parlays.server';
import { espnGames } from './odds.server';
import { loadBoxValues } from './live.server';
import type { LeagueId, Game } from './sports';
import type { SportsLive, TrackingFields } from './parlay-tracking';
import { trackingGame } from './parlay-tracking';
import type { ParlayLeg } from './parlay';

function store() {
  const secret = process.env['PARLAY_BOARD_CACHE_SECRET'], key = process.env['SUPABASE_PUBLISHABLE_KEY'], url = process.env['SUPABASE_URL'];
  if (!secret || !key || !url) return null;
  const client = createClient<Database>(url,key,{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:(input,init)=>{
    const headers = new Headers(init?.headers); if(key.startsWith('sb_') && headers.get('Authorization')===`Bearer ${key}`)headers.delete('Authorization'); headers.set('apikey',key); return fetch(input,{...init,headers});
  }}});
  return async (day:string,cacheKey:string,action:string, payload?:unknown, token?:string) => {
    const res = await client.rpc('parlay_tracking_store',{p_secret:secret,p_day:day,p_key:cacheKey,p_action:action,...(payload===undefined?{}:{p_payload:JSON.parse(JSON.stringify(payload))}),...(token?{p_token:token}:{})});
    if(res.error) throw new Error('Tracking cache unavailable');
    return res.data as {status:string;payload?:unknown;token?:string;updatedAt?:string};
  };
}
export async function savedDailyBoard(sports:LeagueId[],day:string,filters:BoardFilters,mixed:boolean,custom:boolean) {
  const cache = store();
  if(!cache) return {cards:[] as DailyCard[],updatedAt:'',notices:['Parlay storage unavailable; no provider requests made.']};
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({sports:[...sports].sort(),filters:{...filters,sports:[...filters.sports].sort(),kinds:[...filters.kinds].sort()},mixed,custom})));
  const cacheKey=`board:${Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('')}`;
  try {
    const saved=await cache(day,cacheKey,'snapshot');
    if(Array.isArray(saved.payload))return {cards:saved.payload as DailyCard[],updatedAt:saved.updatedAt??'',notices:[] as string[]};
    const data=await dailyPool(sports,day);
    const cards=generateDailyCards(data.pool,filters,mixed,custom,Date.now());
    const result=await cache(day,cacheKey,'snapshot',cards);
    return {cards:Array.isArray(result.payload)?result.payload as DailyCard[]:cards,updatedAt:result.updatedAt??data.updatedAt,notices:data.notices};
  } catch {return {cards:[] as DailyCard[],updatedAt:'',notices:['Saved board unavailable. Try Refresh; no picks were fabricated.']};}
}
async function cachedLive<T>(cache:NonNullable<ReturnType<typeof store>>,day:string,key:string,fetcher:()=>Promise<T>):Promise<{value:T|null;at:string;stale:boolean}> {
  const claim=await cache(day,key,'claim');
  if(claim.status!=='refresh'||!claim.token)return {value:(claim.payload??null) as T|null,at:claim.updatedAt??'',stale:claim.status!=='ready'};
  try {
    const value=await fetcher();
    if(value===null)throw new Error('Provider unavailable');
    const result=await cache(day,key,'finish',value,claim.token);
    return {value,at:result.updatedAt??'',stale:false};
  } catch {await cache(day,key,'release',undefined,claim.token);return {value:(claim.payload??null) as T|null,at:claim.updatedAt??'',stale:true};}
}
export async function trackedSportsLive(league:LeagueId,day:string,legs:(ParlayLeg & TrackingFields)[]):Promise<SportsLive> {
  const unavailable:SportsLive={games:[],boxes:{},available:false,updatedAt:'',stale:true};
  const cache=store(); if(!cache)return unavailable;
  try {
    const score=await cachedLive<Game[]>(cache,day,`score:${league}`,()=>espnGames(league,day).then(g=>{if(g===null)throw new Error('Unavailable');return g;}));
    if(!score.value)return unavailable;
    const relevant=new Set(legs.map(l=>trackingGame(l,score.value!)?.id).filter(Boolean));
    const games=score.value.filter(g=>relevant.has(g.id)&&g.espnId&&(g.status?.state==='in'||g.status?.state==='post'));
    const boxes:SportsLive['boxes']={};const times=[score.at];let stale=score.stale;
    // Only tracked games, once per game across visitors; bound concurrency and work.
    for(let i=0;i<Math.min(games.length,80);i+=3)await Promise.all(games.slice(i,Math.min(i+3,80)).map(async g=>{
      const box=await cachedLive<Record<string,Record<string,number>>>(cache,day,`box:${league}:${g.espnId}`,async()=>{
        const values=await loadBoxValues(league,g.espnId!);if(!values.size)throw new Error('Stats unavailable');return Object.fromEntries(values);
      });
      if(box.value)boxes[g.id]=box.value; if(box.at)times.push(box.at);stale=stale||box.stale;
    }));
    return {games:score.value,boxes,available:true,updatedAt:times.filter(Boolean).sort()[0]??'',stale};
  }catch{return unavailable;}
}
