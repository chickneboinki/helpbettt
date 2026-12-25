import { queryOptions } from '@tanstack/react-query';
import { getSavedDailyBoard } from './parlay-tracking.functions';
import type { BoardFilters } from './daily-parlays';
import type { LeagueId } from './sports';
export const dailyParlayQuery = (sports:LeagueId[],day:string,filters:BoardFilters,mixed:boolean,custom:boolean) => queryOptions({queryKey:['saved-daily-parlays',sports,day,filters,mixed,custom],queryFn:()=>getSavedDailyBoard({data:{sports,day,filters:{...filters,sports:sports},mixed,custom}}),staleTime:5*60_000,retry:false});
