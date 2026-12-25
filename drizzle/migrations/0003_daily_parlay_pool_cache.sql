CREATE TABLE public.daily_parlay_pools (day date NOT NULL, league text NOT NULL CHECK (league IN ('nba','nfl','nhl','mlb','ncaaf','ncaab','soccer')), pool jsonb NOT NULL DEFAULT '[]', updated_at timestamptz, lease_until timestamptz, lease_token uuid, PRIMARY KEY(day,league));
GRANT SELECT(day,league,pool,updated_at) ON public.daily_parlay_pools TO anon, authenticated;
GRANT ALL ON public.daily_parlay_pools TO service_role;
ALTER TABLE public.daily_parlay_pools ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Public upcoming bet pools" ON public.daily_parlay_pools FOR SELECT TO anon, authenticated USING (true);
CREATE FUNCTION public.parlay_pool_cache(p_secret text, p_day date, p_league text, p_action text DEFAULT 'claim', p_token uuid DEFAULT NULL, p_pool jsonb DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r public.daily_parlay_pools; t uuid;
BEGIN
 IF encode(sha256(convert_to(p_secret,'UTF8')),'hex') IS DISTINCT FROM 'a80ff2e7aaad97683df5c689e52f986dbb86bcc222906b8adf6c96d676dbb981' THEN RAISE EXCEPTION 'Not authorized'; END IF;
 IF p_day < current_date - 1 OR p_day > current_date + 7 OR p_league NOT IN ('nba','nfl','nhl','mlb','ncaaf','ncaab','soccer') THEN RAISE EXCEPTION 'Invalid slate'; END IF;
 INSERT INTO public.daily_parlay_pools(day,league) VALUES(p_day,p_league) ON CONFLICT DO NOTHING;
 SELECT * INTO r FROM public.daily_parlay_pools WHERE day=p_day AND league=p_league FOR UPDATE;
 IF p_action='finish' THEN
  IF p_token IS DISTINCT FROM r.lease_token OR r.lease_until < now() OR p_pool IS NULL OR jsonb_typeof(p_pool) <> 'array' OR jsonb_array_length(p_pool)>1500 OR octet_length(p_pool::text)>2000000 THEN RAISE EXCEPTION 'Invalid refresh'; END IF;
  UPDATE public.daily_parlay_pools SET pool=p_pool,updated_at=now(),lease_token=NULL,lease_until=NULL WHERE day=p_day AND league=p_league;
  RETURN jsonb_build_object('status','ready','pool',p_pool,'updatedAt',now());
 ELSIF p_action='release' THEN
  UPDATE public.daily_parlay_pools SET lease_token=NULL,lease_until=NULL WHERE day=p_day AND league=p_league AND lease_token=p_token;
  RETURN jsonb_build_object('status','released');
 ELSIF p_action <> 'claim' THEN RAISE EXCEPTION 'Invalid action'; END IF;
 IF r.updated_at > now()-interval '15 minutes' THEN RETURN jsonb_build_object('status','ready','pool',r.pool,'updatedAt',r.updated_at); END IF;
 IF r.lease_until > now() THEN RETURN jsonb_build_object('status','busy','pool',r.pool,'updatedAt',r.updated_at); END IF;
 t:=gen_random_uuid();
 UPDATE public.daily_parlay_pools SET lease_token=t,lease_until=now()+interval '3 minutes' WHERE day=p_day AND league=p_league;
 RETURN jsonb_build_object('status','refresh','token',t,'pool',r.pool,'updatedAt',r.updated_at);
END $$;
REVOKE ALL ON FUNCTION public.parlay_pool_cache(text,date,text,text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.parlay_pool_cache(text,date,text,text,uuid,jsonb) TO anon,authenticated,service_role;