CREATE TABLE public.parlay_ai_budget (provider text PRIMARY KEY CHECK (provider IN ('lovable','openrouter')), usage_day date NOT NULL DEFAULT ((now() AT TIME ZONE 'UTC')::date), used integer NOT NULL DEFAULT 0, next_allowed timestamptz NOT NULL DEFAULT now());
GRANT ALL ON public.parlay_ai_budget TO service_role;
ALTER TABLE public.parlay_ai_budget ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION public.claim_parlay_ai(p_provider text, p_pause_seconds integer DEFAULT 0) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.parlay_ai_budget%ROWTYPE; d date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
IF p_provider NOT IN ('lovable','openrouter') THEN RETURN false; END IF;
INSERT INTO public.parlay_ai_budget(provider) VALUES(p_provider) ON CONFLICT DO NOTHING;
SELECT * INTO r FROM public.parlay_ai_budget WHERE provider=p_provider FOR UPDATE;
IF r.usage_day<>d THEN UPDATE public.parlay_ai_budget SET usage_day=d,used=0,next_allowed=now() WHERE provider=p_provider; r.used:=0; r.next_allowed:=now(); END IF;
IF p_pause_seconds>0 THEN UPDATE public.parlay_ai_budget SET next_allowed=greatest(next_allowed,now()+make_interval(secs=>least(p_pause_seconds,86400))) WHERE provider=p_provider; RETURN false; END IF;
IF r.used>=8 OR r.next_allowed>now() THEN RETURN false; END IF;
UPDATE public.parlay_ai_budget SET used=used+1,next_allowed=now()+interval '30 seconds' WHERE provider=p_provider;
RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.claim_parlay_ai(text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_parlay_ai(text,integer) TO anon,authenticated,service_role;