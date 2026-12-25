import { queryOptions } from '@tanstack/react-query';
import { getDailyParlayPool } from './daily-parlays.functions';
import type { LeagueId } from './sports';
export const dailyParlayQuery = (sports:LeagueId[],day:string) => queryOptions({queryKey:['daily-parlay-pool',sports,day],queryFn:()=>getDailyParlayPool({data:{sports,day}}),staleTime:5*60_000,retry:false});
