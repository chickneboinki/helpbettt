CREATE TABLE public.parlay_tracking_cache(day date NOT NULL, cache_key text NOT NULL, payload jsonb, updated_at timestamptz, lease_until timestamptz, lease_token uuid, PRIMARY KEY(day,cache_key));
GRANT SELECT ON public.parlay_tracking_cache TO anon,authenticated;
GRANT ALL ON public.parlay_tracking_cache TO service_role;
ALTER TABLE public.parlay_tracking_cache ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Server-only tracking cache" ON public.parlay_tracking_cache FOR SELECT TO anon,authenticated USING(false);
CREATE OR REPLACE FUNCTION public.parlay_tracking_store(p_secret text,p_day date,p_key text,p_action text DEFAULT 'claim',p_token uuid DEFAULT NULL,p_payload jsonb DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE r public.parlay_tracking_cache; t uuid;
BEGIN
 IF encode(sha256(convert_to(p_secret,'UTF8')),'hex') IS DISTINCT FROM 'a80ff2e7aaad97683df5c689e52f986dbb86bcc222906b8adf6c96d676dbb981' THEN RAISE EXCEPTION 'Not authorized'; END IF;
 IF p_day<current_date-1 OR p_day>current_date+7 OR p_key !~ '^(board:[a-f0-9]{64}|score:(nba|nfl|nhl|mlb|ncaaf|ncaab|soccer)|box:(nba|nfl|nhl|mlb|ncaaf|ncaab|soccer):[0-9]{1,20})$' THEN RAISE EXCEPTION 'Invalid cache key'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.parlay_tracking_cache WHERE day=p_day AND cache_key=p_key) AND (SELECT count(*) FROM public.parlay_tracking_cache WHERE day=p_day)>=2000 THEN RAISE EXCEPTION 'Daily storage limit reached'; END IF;
 INSERT INTO public.parlay_tracking_cache(day,cache_key) VALUES(p_day,p_key) ON CONFLICT DO NOTHING;
 SELECT * INTO r FROM public.parlay_tracking_cache WHERE day=p_day AND cache_key=p_key FOR UPDATE;
 IF p_action='snapshot' AND p_key LIKE 'board:%' THEN
  IF r.payload IS NOT NULL THEN RETURN jsonb_build_object('status','ready','payload',r.payload,'updatedAt',r.updated_at); END IF;
  IF p_payload IS NOT NULL THEN
   IF jsonb_typeof(p_payload)<>'array' OR jsonb_array_length(p_payload)>20 OR octet_length(p_payload::text)>1000000 THEN RAISE EXCEPTION 'Invalid board'; END IF;
   IF jsonb_array_length(p_payload)>0 THEN UPDATE public.parlay_tracking_cache SET payload=p_payload,updated_at=now() WHERE day=p_day AND cache_key=p_key; END IF;
   RETURN jsonb_build_object('status','ready','payload',p_payload,'updatedAt',now());
  END IF;
  RETURN jsonb_build_object('status','empty');
 END IF;
 IF p_key LIKE 'board:%' THEN RAISE EXCEPTION 'Snapshot action required'; END IF;
 IF p_action='finish' THEN
  IF p_token IS DISTINCT FROM r.lease_token OR r.lease_until<now() OR p_payload IS NULL OR octet_length(p_payload::text)>2000000 THEN RAISE EXCEPTION 'Invalid refresh'; END IF;
  UPDATE public.parlay_tracking_cache SET payload=p_payload,updated_at=now(),lease_until=NULL,lease_token=NULL WHERE day=p_day AND cache_key=p_key;
  RETURN jsonb_build_object('status','ready','payload',p_payload,'updatedAt',now());
 ELSIF p_action='release' THEN
  UPDATE public.parlay_tracking_cache SET lease_until=NULL,lease_token=NULL WHERE day=p_day AND cache_key=p_key AND lease_token=p_token;
  RETURN jsonb_build_object('status','released');
 ELSIF p_action<>'claim' THEN RAISE EXCEPTION 'Invalid action'; END IF;
 IF r.updated_at>now()-interval '90 seconds' THEN RETURN jsonb_build_object('status','ready','payload',r.payload,'updatedAt',r.updated_at); END IF;
 IF r.lease_until>now() THEN RETURN jsonb_build_object('status','busy','payload',r.payload,'updatedAt',r.updated_at); END IF;
 t:=gen_random_uuid(); UPDATE public.parlay_tracking_cache SET lease_until=now()+interval '2 minutes',lease_token=t WHERE day=p_day AND cache_key=p_key;
 RETURN jsonb_build_object('status','refresh','token',t,'payload',r.payload,'updatedAt',r.updated_at);
END $$;
REVOKE ALL ON FUNCTION public.parlay_tracking_store(text,date,text,text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.parlay_tracking_store(text,date,text,text,uuid,jsonb) TO anon,authenticated,service_role;