import type { ParlayLeg } from './parlay';
import type { Game } from './sports';
import { boxStat } from './live-props';

export type TrackingFields = { gameHome?: string; gameAway?: string; gameId?: string; marketKey?: string; line?: number; teamSide?: 'home' | 'away'; side?: 'Over' | 'Under'; startsAt?: string };
export type LegState = 'Pending' | 'Live' | 'Hit' | 'Miss' | 'Push' | 'Unavailable';
export type LegProgress = { state: LegState; gameInfo: string; progress: string };
export type SportsLive = { games: Game[]; boxes: Record<string, Record<string, Record<string, number>>>; available: boolean; updatedAt: string; stale?: boolean };
const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
export function trackingGame(leg: ParlayLeg & TrackingFields, games: Game[]): Game | undefined {
  return games.find(g => g.league === leg.league && (leg.gameId === g.id || leg.gameId === g.espnId ||
    (leg.gameHome && leg.gameAway && norm(leg.gameHome) === norm(g.home.name) && norm(leg.gameAway) === norm(g.away.name)) ||
    norm(leg.detail) === norm(`${g.away.abbr} @ ${g.home.abbr}`) || norm(leg.detail) === norm(`${g.away.name} @ ${g.home.name}`)));
}
export function gradeTrackedValue(actual: number, line: number, side: 'Over' | 'Under' | 'Milestone', final: boolean): LegState {
  if (side === 'Milestone') return actual >= line ? 'Hit' : final ? 'Miss' : 'Live';
  if (!final) return 'Live'; // Overs/unders can change; do not settle early.
  return actual === line ? 'Push' : (side === 'Over' ? actual > line : actual < line) ? 'Hit' : 'Miss';
}
export function trackLeg(leg: ParlayLeg & TrackingFields, live?: SportsLive): LegProgress {
  const game = trackingGame(leg, live?.games ?? []);
  if (!game?.status) return { state:'Unavailable', gameInfo:leg.detail, progress:'Game status unavailable' };
  const status = game.status;
  const final = status.state === 'post';
  const gameInfo = `${game.away.abbr} @ ${game.home.abbr} · ${status.state === 'pre' ? 'Not started' : final ? 'Final' : 'Live'} · ${status.detail}${status.clock && status.state === 'in' ? ` · ${status.clock}` : ''}${status.homeScore != null && status.awayScore != null && status.state !== 'pre' ? ` · ${status.awayScore}–${status.homeScore}` : ''}`;
  if (/postpon|cancel|suspend|delay/i.test(status.detail)) return {state:'Unavailable',gameInfo,progress:'Awaiting game update / sportsbook rules'};
  if (status.state === 'pre') return {state:'Pending',gameInfo,progress:'Waiting for game to start'};
  const unknown = ():LegProgress => ({state:'Unavailable',gameInfo,progress:'Stat or selection unavailable — not graded'});
  if (leg.kind === 'prop' || leg.kind === 'milestone') {
    if (!leg.player || !leg.marketKey || leg.line == null) return unknown();
    // Exact normalized names only: never confuse Miles with Mikal Bridges.
    const matches = Object.entries(live?.boxes[game.id] ?? {}).filter(([name]) => norm(name) === norm(leg.player!));
    const actual = matches.length === 1 ? boxStat(matches[0]?.[1],leg.marketKey) : null;
    if (actual === null) return unknown();
    const side = leg.kind === 'milestone' ? 'Milestone' : leg.side;
    if (!side) return unknown();
    const state = gradeTrackedValue(actual,leg.line,side,final);
    const reached = side === 'Milestone' ? actual >= leg.line : side === 'Over' ? actual > leg.line : actual < leg.line;
    return {state,gameInfo,progress:`${actual} / ${leg.line}${side === 'Milestone' ? '+' : ''}${!final && side !== 'Milestone' ? reached ? ' · On track, not final' : ' · Not at target yet' : ''}`};
  }
  if (status.homeScore == null || status.awayScore == null) return unknown();
  const lead = status.homeScore - status.awayScore;
  if (leg.kind === 'moneyline') {
    if (!leg.teamSide) return unknown();
    // Soccer three-way ties lose; other tied finals await sportsbook rules.
    const margin = leg.teamSide === 'home' ? lead : -lead;
    return {state:!final ? 'Live' : margin > 0 ? 'Hit' : margin < 0 || leg.league === 'soccer' ? 'Miss' : 'Unavailable',gameInfo,progress:`${game[leg.teamSide].abbr} ${margin > 0 ? 'leading' : margin < 0 ? 'trailing' : 'tied'}${!final ? ' · Not final' : ''}`};
  }
  if (leg.line == null) return unknown();
  if (leg.kind === 'spread') {
    if (!leg.teamSide) return unknown();
    const adjusted = (leg.teamSide === 'home' ? lead : -lead) + leg.line;
    return {state:final ? adjusted > 0 ? 'Hit' : adjusted < 0 ? 'Miss' : 'Push' : 'Live',gameInfo,progress:`Adjusted margin ${adjusted > 0 ? '+' : ''}${adjusted}${!final ? ' · Not final' : ''}`};
  }
  if (!leg.side) return unknown();
  const total = status.homeScore + status.awayScore;
  return {state:gradeTrackedValue(total,leg.line,leg.side,final),gameInfo,progress:`${total} / ${leg.line} total${!final ? ' · Not final' : ''}`};
}
export function summarizeTracking(legs: LegProgress[]) {
  const counts = {Hit:0,Miss:0,Push:0,Live:0,Pending:0,Unavailable:0};
  legs.forEach(l => counts[l.state]++);
  const state = counts.Miss ? 'Missed' : counts.Unavailable ? 'Unverified' : counts.Hit === legs.length && legs.length ? 'All hit' : counts.Hit + counts.Push === legs.length && legs.length ? 'Completed · push' : counts.Live || counts.Hit ? 'Alive' : 'Pending';
  return {counts,state};
}
