import { createFileRoute, Link } from '@tanstack/react-router';
import { useQueryClient, useSuspenseQuery, useQueries } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { RefreshCw, SlidersHorizontal, ShieldCheck, Layers } from 'lucide-react';
import { PageHeader } from '@/components/app/ui';
import { ParlayShareActions } from '@/components/app/parlay-share-actions';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { LEAGUES, type LeagueId } from '@/lib/sports';
import { todayISO } from '@/lib/dates';
import { dailyParlayQuery } from '@/lib/daily-parlays-queries';
import { DEFAULT_FILTERS, type BoardFilters, type DailyCard } from '@/lib/daily-parlays';
import type { Kind } from '@/lib/parlay-engine';
import { formatAmerican } from '@/lib/odds-math';
import { cn } from '@/lib/utils';
import { getTrackedSportsLive } from '@/lib/parlay-tracking.functions';
import { trackLeg, summarizeTracking, type SportsLive } from '@/lib/parlay-tracking';

const searchSchema = z.object({ sport:z.string().default('nba').catch('nba'),day:z.string().optional(),sort:z.string().default('recommended').catch('recommended'),tier:z.string().default('all').catch('all'),custom:z.boolean().default(false).catch(false),sports:z.array(z.string()).default([]).catch([]),kinds:z.array(z.string()).default(['milestone','prop','moneyline']).catch(['milestone','prop','moneyline']),side:z.string().default('Both').catch('Both'),legs:z.number().default(0).catch(0),hit:z.number().default(80).catch(80),stake:z.number().default(10).catch(10),profit:z.number().default(50).catch(50),home:z.boolean().default(false).catch(false),exclude:z.string().default('').catch(''),cushion:z.boolean().default(false).catch(false) });
const validSports = (sports:string[]):LeagueId[] => LEAGUES.filter((l)=>sports.includes(l.id)).map((l)=>l.id);
const selectedSports = (sport:string,sports:string[]):LeagueId[] => sport === 'mixed' ? (validSports(sports).length ? validSports(sports) : ['nba','nfl','nhl']) : (validSports([sport]).length ? validSports([sport]) : ['nba']);
const validDay = (day:string|undefined) => day && /^\d{4}-\d{2}-\d{2}$/.test(day) && Date.parse(day) >= Date.parse(todayISO()) - 86400000 && Date.parse(day) <= Date.now()+7*86400000 ? day : todayISO();
const markets:{id:Kind;label:string}[] = [{id:'milestone',label:'Milestones'},{id:'prop',label:'Player over/unders'},{id:'moneyline',label:'Moneylines'},{id:'spread',label:'Spreads'},{id:'total',label:'Game totals'}];
function boardFilters(search:z.infer<typeof searchSchema>):BoardFilters { return {...DEFAULT_FILTERS,sports:selectedSports(search.sport,search.sports),kinds:markets.filter((m)=>search.kinds.includes(m.id)).map((m)=>m.id),side:search.side==='Over'?'Over':search.side==='Under'?'Under':'Both',legs:Math.max(0,Math.min(25,Math.floor(search.legs))),minHit:Math.max(0,Math.min(100,search.hit)),stake:Math.max(1,Math.min(10000,search.stake)),profit:Math.max(1,Math.min(100000,search.profit)),homeOnly:search.home,exclude:search.exclude.slice(0,500),cushioned:search.cushion}; }
export const Route = createFileRoute('/parlays')({
  validateSearch:searchSchema,
  loaderDeps:({search})=>({sports:selectedSports(search.sport,search.sports),day:validDay(search.day),filters:boardFilters(search),mixed:search.sport==='mixed',custom:search.custom}),
  loader:({context,deps})=>context.queryClient.ensureQueryData(dailyParlayQuery(deps.sports,deps.day,deps.filters,deps.mixed,deps.custom)),
  pendingMs:300,
  pendingComponent:()=> <main className="mx-auto max-w-6xl px-4 py-10"><h1 className="font-display text-3xl font-black">Daily parlays</h1><p role="status" className="mt-4">Checking upcoming games and recent stats… No AI credits used.</p></main>,
  errorComponent:({reset})=><main className="p-10 text-center"><p>Couldn’t load the daily board.</p><button onClick={reset} className="mt-4 rounded-lg border p-3">Try again</button></main>,
  notFoundComponent:()=> <p className="p-10">Daily board not found.</p>,
  head:()=>({meta:[{title:'Daily parlays — Edgeline'},{name:'description',content:'Browse upcoming mixed-sport and single-sport parlays, compare payout tiers and build filtered slips without AI.'},{property:'og:title',content:'Daily parlays — Edgeline'},{property:'og:description',content:'Real upcoming bets, recent stats and credit-free custom parlay filters.'},{property:'og:type',content:'website'},{name:'twitter:card',content:'summary'}]}),
  component:ParlaysPage,
});
function Choice({label,value,items,onChange}:{label:string;value:string;items:{value:string;label:string}[];onChange:(value:string)=>void}) {
  return <label className="space-y-1 text-xs font-bold"><span>{label}</span><Select value={value} onValueChange={onChange}><SelectTrigger aria-label={label}><SelectValue /></SelectTrigger><SelectContent>{items.map((i)=><SelectItem key={i.value} value={i.value}>{i.label}</SelectItem>)}</SelectContent></Select></label>;
}
function ParlaysPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const sports = selectedSports(search.sport,search.sports);
  const day = validDay(search.day);
  const filters = boardFilters(search);
  const query = dailyParlayQuery(sports,day,filters,search.sport==='mixed',search.custom);
  const {data,isFetching} = useSuspenseQuery(query);
  const client = useQueryClient();
  const [ready,setReady] = useState(false);
  const [trackingOn,setTrackingOn] = useState(true);
  const [visibleCount,setVisibleCount] = useState(6);
  const [compact,setCompact] = useState(false);
  useEffect(()=>setVisibleCount(6),[search]);
  useEffect(()=>setReady(true),[]);
  const generated = data.cards;
  const trackedLeagues = LEAGUES.filter(l=>generated.some(c=>c.legs.some(leg=>leg.league===l.id)));
  const liveQueries = useQueries({queries:trackedLeagues.map(l=> {
    const legs=[...new Map(generated.flatMap(c=>c.legs).filter(leg=>leg.league===l.id).map(leg=>[leg.id,leg])).values()];
    return {queryKey:['parlay-live',l.id,day,legs.map(leg=>leg.id).sort()],queryFn:()=>getTrackedSportsLive({data:{league:l.id,day,legs:legs.map(leg=>({...leg,league:l.id}))}}),enabled:ready,staleTime:90_000,retry:false,refetchOnWindowFocus:false,refetchInterval:trackingOn?120_000:false,refetchIntervalInBackground:false};
  })});
  const liveByLeague = Object.fromEntries(trackedLeagues.map((l,i)=>[l.id,liveQueries[i]?.data]));
  const liveFetching = liveQueries.some(q=>q.isFetching);
  const liveTimes = liveQueries.map(q=>q.data?.updatedAt).filter((t):t is string=>Boolean(t));
  const cards = generated.filter((c)=>search.tier==='all'||c.tier===search.tier).sort((a,b)=> search.sort==='payout-high'?b.payout-a.payout:search.sort==='payout-low'?a.payout-b.payout:search.sort==='legs'?a.legs.length-b.legs.length:search.sort==='history'?history(b)-history(a):b.chance-a.chance);
  const update = (values:Partial<typeof search>) => navigate({search:(prev)=>({...prev,...values})});
  return <>
    <PageHeader title="Daily parlays" right={<span className="flex shrink-0 items-center gap-1 rounded-full bg-card px-3 py-2 text-xs font-bold text-primary"><ShieldCheck className="size-4" />No AI credits</span>}>
      <p className="mb-4 max-w-2xl text-sm text-ink">Real picks. Live tracking. Different players. Payouts for every appetite — built with stats, not AI.</p>
      <div className="no-scrollbar flex gap-2 overflow-x-auto" role="tablist" aria-label="Parlay sports">{[{id:'mixed',label:'Mixed'},...LEAGUES].map((l)=><Link role="tab" aria-selected={search.sport===l.id} to="/parlays" search={(prev)=>({...prev,sport:l.id,tier:'all'})} key={l.id} className={cn('shrink-0 rounded-full px-4 py-2 text-sm font-bold',search.sport===l.id?'bg-ink text-ink-foreground':'bg-card/70 text-foreground')}>{l.label}</Link>)}</div>
    </PageHeader>
    <main className="mx-auto max-w-6xl space-y-5 px-4 py-6">
      <div className="grid gap-3 sm:flex sm:items-end sm:justify-between">
        <div className="flex flex-wrap items-end gap-3"><label className="text-xs font-bold">Slate date<input aria-label="Slate date" type="date" value={day} min={todayISO()} max={new Date(Date.now()+7*86400000).toISOString().slice(0,10)} onChange={(e)=>update({day:e.target.value})} className="mt-1 block h-9 rounded-lg border bg-card px-3" /></label><button disabled={!ready||isFetching} onClick={()=>{client.invalidateQueries({queryKey:query.queryKey});client.invalidateQueries({queryKey:['parlay-live']});}} className="flex h-9 items-center gap-2 rounded-lg border px-3 text-sm font-bold"><RefreshCw className={cn('size-4',isFetching&&'animate-spin')} />{isFetching?'Refreshing…':'Refresh'}</button></div>
        <button disabled={!ready} aria-expanded={search.custom} onClick={()=>update({custom:!search.custom,tier:'all'})} className="flex items-center justify-center gap-2 rounded-full bg-primary px-5 py-3 text-sm font-bold text-primary-foreground"><SlidersHorizontal className="size-4" />{search.custom?'Browse daily board':'Build my own'}</button>
      </div>
      <p className="text-xs text-muted-foreground">{data.updatedAt?`Stats fetched ${new Date(data.updatedAt).toLocaleString('en-US',{timeZone:'UTC'})} UTC. `:''}Generated slips are saved for this date and filter set, including started games. New slips use upcoming games only. Up to 60 prop markets per sport are researched; this is not an exhaustive board.</p>
      {data.notices.map((n)=><p key={n} role="status" className="rounded-lg border bg-muted p-3 text-sm">{n}</p>)}
      {search.custom && <section aria-label="Custom parlay filters" className="space-y-5 rounded-2xl border bg-card p-5">
        <div><h2 className="font-display text-xl font-black">Build your own lineup</h2><p className="text-xs text-muted-foreground">Choose filters to create a saved set of upcoming slips. No AI calls are made; shared stats are reused.</p></div>
        {search.sport==='mixed'&& <fieldset><legend className="mb-2 text-xs font-bold">Sports to mix (choose at least two)</legend><div className="flex flex-wrap gap-3">{LEAGUES.map((l)=><label key={l.id} className="flex items-center gap-2 text-sm"><Checkbox checked={sports.includes(l.id)} onCheckedChange={(on)=>update({sports:on?[...sports,l.id]:sports.filter((s)=>s!==l.id)})}/>{l.label}</label>)}</div></fieldset>}
        <fieldset><legend className="mb-2 text-xs font-bold">Bet types</legend><div className="flex flex-wrap gap-3">{markets.map((m)=><label key={m.id} className="flex items-center gap-2 text-sm"><Checkbox checked={search.kinds.includes(m.id)} onCheckedChange={(on)=>update({kinds:on?[...search.kinds,m.id]:search.kinds.filter((k)=>k!==m.id)})}/>{m.label}</label>)}</div></fieldset>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <Choice label="Over / under" value={filters.side} items={['Both','Over','Under'].map((v)=>({value:v,label:v==='Both'?'Either side':`${v} only`}))} onChange={(side)=>update({side})}/>
          <Choice label="Leg count" value={String(filters.legs)} items={[0,2,3,4,5,6,7,8,9,10,12,15,20,25].map((n)=>({value:String(n),label:n?`${n} legs`:'Auto (up to 25)'}))} onChange={(v)=>update({legs:Number(v)})}/>
          <Choice label="Minimum L5 & L10" value={String(filters.minHit)} items={[0,60,70,80,90,100].map((n)=>({value:String(n),label:n?`${n}%+`:'Any / missing allowed'}))} onChange={(v)=>update({hit:Number(v)})}/>
          <label className="space-y-1 text-xs font-bold">Stake ($)<input aria-label="Stake ($)" type="number" min="1" max="10000" value={filters.stake} onChange={(e)=>update({stake:Number(e.target.value)})} className="h-9 w-full rounded-md border bg-background px-3" /></label>
          <label className="space-y-1 text-xs font-bold">Target profit ($)<input aria-label="Target profit ($)" type="number" min="1" value={filters.profit} onChange={(e)=>update({profit:Number(e.target.value)})} className="h-9 w-full rounded-md border bg-background px-3" /></label>
          <label className="col-span-2 space-y-1 text-xs font-bold">Exclude players or teams<input aria-label="Exclude players or teams" value={search.exclude} onChange={(e)=>update({exclude:e.target.value})} placeholder="Names separated by commas" className="h-9 w-full rounded-md border bg-background px-3" /></label>
        </div>
        <div className="flex flex-wrap gap-4"><label className="flex items-center gap-2 text-sm"><Checkbox checked={search.home} onCheckedChange={(v)=>update({home:v===true})}/>Home favorites only for moneylines</label><label className="flex items-center gap-2 text-sm"><Checkbox checked={search.cushion} onCheckedChange={(v)=>update({cushion:v===true})}/>Cleared the line in all 10 recent games</label></div>
        <button onClick={()=>{client.invalidateQueries({queryKey:query.queryKey}); document.getElementById('parlay-results')?.scrollIntoView({behavior:'smooth',block:'start'});}} className="rounded-lg bg-ink px-5 py-3 text-sm font-bold text-ink-foreground">Generate parlays</button>
        <p className="text-xs text-muted-foreground">Your minimum history and exclusions stay strict. If the target is unavailable, we show a labeled alternative — never made-up legs.</p>
      </section>}
      <section id="parlay-results" className="scroll-mt-20 space-y-4">
        <div className="grid gap-3 md:flex md:items-end md:justify-between"><div><h2 className="flex items-center gap-2 font-display text-xl font-black"><Layers className="size-5" />{search.custom?'Your generated parlays':'Today’s picks'} <span className="text-sm font-medium text-muted-foreground">({cards.length})</span></h2><p className="mt-1 text-xs text-muted-foreground">Up to 20 unique slips per tab, ranked by estimated combined chance. Higher payout means more risk.</p></div><div className="grid grid-cols-2 gap-3"><Choice label="Payout tier" value={search.tier} items={['all',...(search.custom?['Custom']:['Lower payout','Balanced','Higher payout','Longshot','Big longshot'])].map((v)=>({value:v,label:v==='all'?'All payouts':v}))} onChange={(tier)=>update({tier})}/><Choice label="Sort parlays" value={search.sort} items={[{value:'recommended',label:'Estimated chance'},{value:'payout-high',label:'Payout: high to low'},{value:'payout-low',label:'Payout: low to high'},{value:'legs',label:'Fewest legs'},{value:'history',label:'Recent hit rate'}]} onChange={(sort)=>update({sort})}/></div></div>
        {generated.length > 0 && generated.length < 20 && <p role="status" className="rounded-lg border bg-muted p-3 text-xs text-muted-foreground">{generated.length} unique slips available under these filters. Not enough compatible bets for 20; no duplicate slips or invented picks added.</p>}
        <section aria-label="Live parlay tracking" className="space-y-2 rounded-xl border bg-card p-4"><div className="flex flex-wrap items-center justify-between gap-3"><h3 className="text-sm font-bold">Live parlay tracking</h3><label className="flex items-center gap-2 text-xs font-bold"><Checkbox checked={trackingOn} onCheckedChange={v=>setTrackingOn(v===true)}/>Auto-update tracking</label></div><p role="status" className="text-xs text-muted-foreground">{liveFetching?'Updating game scores and player stats…':liveTimes.length?`Last live update: ${new Date(liveTimes.sort()[0]!).toLocaleString('en-US',{timeZone:'UTC'})} UTC.`:'Waiting for live game data.'} {trackingOn?'Checks every 2 minutes while this page is open.':'Auto-updates paused; use Refresh.'} Shared updates, no AI credits.</p>{liveQueries.some(q=>q.isError||q.data?.stale||q.data?.available===false)&&<p className="text-xs text-muted-foreground">Some live data is delayed or unavailable. Unknown stats are not counted as misses.</p>}<p className="text-xs text-muted-foreground">Hit/miss badges are stat-based estimates, not sportsbook settlements. Milestones can reach their target live; other bets wait for final scores. DNP, canceled games, corrections and voids follow your sportsbook’s rules.</p></section>
        <label className="flex items-center gap-2 text-xs font-bold"><Checkbox checked={compact} onCheckedChange={(on)=>setCompact(on===true)}/>Compact view</label>
        {!cards.length?<div role="status" className="rounded-2xl border bg-card px-5 py-12 text-center"><h3 className="font-bold">No compatible parlays available</h3><p className="mx-auto mt-2 max-w-lg text-sm text-muted-foreground">There may be no upcoming games, insufficient verified history, or too few bets matching your filters. Try another sport, fewer legs, or a different bet type. No picks were invented.</p></div>:<div className="grid items-start gap-4 md:grid-cols-2 lg:grid-cols-3">{cards.slice(0,visibleCount).map((card)=><ParlayCard key={card.id} card={card} compact={compact} live={liveByLeague}/>)}</div>}
        {cards.length > visibleCount && <button onClick={()=>setVisibleCount((n)=>n+6)} className="rounded-full border px-5 py-3 text-sm font-bold">Show more parlays ({cards.length-visibleCount} remaining)</button>}
      </section>
      <p className="rounded-xl bg-muted p-4 text-xs text-muted-foreground">No guaranteed wins. L5/L10 describe past games, not the probability this slip hits. Combined chance assumes independent legs; same-game picks are correlated. Payouts include your stake and are estimates; verify availability, injuries, lineups and final pricing with your sportsbook. Only wager what you can afford to lose.</p>
    </main>
  </>;
}
function history(card:DailyCard) { const legs=card.legs.filter((l)=>l.l10!=null);return legs.length?legs.reduce((n,l)=>n+(l.l10??0),0)/legs.length:0; }
function averageHistory(card:DailyCard,key:'l5'|'l10') { const legs=card.legs.filter((l)=>l[key]!=null);return legs.length?`${(legs.reduce((n,l)=>n+(l[key]??0),0)/legs.length).toFixed(0)}% (${legs.length}/${card.legs.length} legs)`:'N/A'; }
function ParlayCard({card,compact,live}:{card:DailyCard;compact:boolean;live:Record<string,SportsLive|undefined>}) {
  const progress=card.legs.map(l=>trackLeg(l,live[l.league]));
  const summary=summarizeTracking(progress);
  return <article className="overflow-hidden rounded-2xl border bg-card shadow-card" aria-label={`${card.tier} parlay`}>
    <div className="border-b p-5"><div className="flex items-center justify-between gap-2"><span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-bold text-primary">{card.tier}</span><span className="text-xs font-bold text-muted-foreground">{card.legs.length} legs</span></div><h3 className="mt-4 font-display text-xl font-black">Bet ${card.stake} · Win ${(card.payout-card.stake).toFixed(2)}</h3><p className="mt-1 text-sm font-bold text-primary">${card.payout.toFixed(2)} total return <span className="font-normal text-muted-foreground">· estimated</span></p><div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground"><span>{formatAmerican(card.odds)} combined estimate</span><span className="font-bold text-foreground">{(card.chance*100).toFixed(1)}% pregame estimated chance*</span><span>{card.chance >= .5 ? 'Lower risk — not safe' : card.chance >= .2 ? 'High risk' : 'Longshot — very high risk'}</span></div><p className="mt-2 text-xs text-muted-foreground">Average L5: {averageHistory(card,'l5')} · Average L10: {averageHistory(card,'l10')}</p><p className="mt-1 text-xs text-muted-foreground">*Independent-leg estimate, not a verified win probability.</p>{!card.targetMet&&<p className="mt-2 text-xs font-bold text-muted-foreground">${card.targetProfit} profit target unavailable; closest eligible slip.</p>}</div>
    <div className="p-5"><div className="mb-4 rounded-lg bg-muted p-3"><p className="text-sm font-bold">{summary.state}</p><p className="text-xs text-muted-foreground">{summary.counts.Hit}/{card.legs.length} Hit · {summary.counts.Miss} Miss · {summary.counts.Live} Live · {summary.counts.Pending} Pending · {summary.counts.Push} Push · {summary.counts.Unavailable} Unavailable</p></div><details open={!compact}><summary className="mb-3 cursor-pointer text-xs font-bold">View {card.legs.length} picks</summary><ol className="space-y-3">{card.legs.map((l,i)=><li key={l.id} className="flex gap-2"><span className="mt-0.5 text-xs text-muted-foreground">{i+1}.</span><div className="min-w-0"><p className="text-sm font-bold">{l.label}</p><span className={cn("my-1 inline-block rounded-full border px-2 py-0.5 text-xs font-bold",progress[i]?.state==='Hit'?'text-primary':progress[i]?.state==='Miss'?'text-destructive':'text-muted-foreground')}>{progress[i]?.state}</span><p className="text-xs text-muted-foreground">{progress[i]?.gameInfo}</p><p className="mt-1 text-xs font-bold">{progress[i]?.progress}</p><p className="text-xs text-muted-foreground">{l.league.toUpperCase()}{l.kind==='prop'||l.kind==='milestone'?` · L5 ${l.l5==null?'N/A':`${l.l5}%`} · L10 ${l.l10==null?'N/A':`${l.l10}%`}`:' · Model / market estimate'}</p></div></li>)}</ol></details><p className="mt-4 text-xs text-muted-foreground">{card.overlap?`${card.overlap} player/team selections overlap earlier cards; slips are not independent.`:'Fresh player/team selections versus earlier cards.'}</p><details className="mt-3 text-xs"><summary className="cursor-pointer font-bold">Details & share</summary><p className="mt-2 text-muted-foreground">{card.note}</p><ParlayShareActions result={card}/></details></div>
  </article>;
}
