import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { dailyPool } from './daily-parlays.server';
export const getDailyParlayPool = createServerFn({method:'GET'})
  .inputValidator((input) => z.object({ sports:z.array(z.enum(['nba','nfl','nhl','mlb','ncaaf','ncaab','soccer'])).min(1).max(7),day:z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(input))
  .handler(({data}) => dailyPool([...new Set(data.sports)],data.day));
