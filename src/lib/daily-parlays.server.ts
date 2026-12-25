import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/integrations/supabase/types';
import { candidates } from './parlay.server';
import type { DailyLeg } from './daily-parlays';
import type { LeagueId } from './sports';

export async function dailyPool(sports: LeagueId[], day: string) {
  const secret = process.env['PARLAY_BOARD_CACHE_SECRET'];
  const key = process.env['SUPABASE_PUBLISHABLE_KEY'];
  const url = process.env['SUPABASE_URL'];
  if (!secret || !key || !url) return { pool: [] as DailyLeg[], updatedAt: '', notices: ['Daily board storage is unavailable. No provider requests were made.'] };
  const client = createClient<Database>(url, key, { auth: { persistSession:false,autoRefreshToken:false },global: { fetch:(input,init) => {
    const headers = new Headers(init?.headers); if (key.startsWith('sb_') && headers.get('Authorization') === `Bearer ${key}`) headers.delete('Authorization'); headers.set('apikey',key); return fetch(input,{...init,headers});
  } } });
  const pool: DailyLeg[] = [];
  const notices: string[] = [];
  const times: string[] = [];
  // Sequential sports keep each invocation below the providers' outbound connection budget.
  for (const league of sports) {
    const args = { p_secret:secret,p_day:day,p_league:league };
    const claim = await client.rpc('parlay_pool_cache',args);
    if (claim.error || !claim.data || typeof claim.data !== 'object' || Array.isArray(claim.data)) { notices.push(`${league.toUpperCase()} cache unavailable; no repeated provider requests made.`); continue; }
    const state = claim.data as { status?:string;token?:string;pool?:unknown;updatedAt?:string };
    let legs = Array.isArray(state.pool) ? state.pool as DailyLeg[] : [];
    let timestamp = state.updatedAt ?? '';
    if (state.status === 'refresh' && state.token) {
      try {
        const fresh = await candidates([league],day,true);
        // Never store AI prompts or large context strings in the public board.
        legs = fresh.map(({ context: _context, playerContext: _playerContext, ...leg }) => leg);
        const result = await client.rpc('parlay_pool_cache',{...args,p_action:'finish',p_token:state.token,p_pool:JSON.parse(JSON.stringify(legs))});
        if (result.error) throw new Error('Cache write failed');
        timestamp = new Date().toISOString();
      } catch {
        await client.rpc('parlay_pool_cache',{...args,p_action:'release',p_token:state.token});
        legs = Array.isArray(state.pool) ? state.pool as DailyLeg[] : [];
        notices.push(`${league.toUpperCase()} could not refresh; previously fetched bets are shown if available.`);
      }
    } else if (state.status === 'busy') notices.push(`${league.toUpperCase()} is refreshing. Try Refresh shortly; other visitors share the same refresh.`);
    pool.push(...legs.filter((l) => l.startsAt && Date.parse(l.startsAt) > Date.now()));
    if (timestamp) times.push(timestamp);
  }
  return { pool,updatedAt:times.sort()[0] ?? '',notices };
}
