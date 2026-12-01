-- ラボいる? (vr-lab) — Supabase PostgreSQL Schema & Realtime Setup
-- Project: vr-lab (cihdmimvqrdtqpsrhnuj)
-- Features:
--   1. Shared lab config, crew roster (max 60), and daily presence statuses
--   2. Automatic JST 00:00 privacy reset (no historical attendance logs stored)
--   3. Row Level Security (RLS) + SECURITY DEFINER RPCs with strict input validation
--   4. Supabase Realtime publication on lab_config, lab_members, lab_statuses

CREATE TABLE IF NOT EXISTS public.lab_config (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  lab_name text NOT NULL DEFAULT '' CHECK (char_length(lab_name) <= 30),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.lab_config (id, lab_name)
VALUES (1, '')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.lab_members (
  id text PRIMARY KEY CHECK (id ~ '^[0-9a-f]{8}$'),
  name text NOT NULL UNIQUE CHECK (char_length(btrim(name)) BETWEEN 1 AND 20),
  emoji text NOT NULL DEFAULT '🙂' CHECK (char_length(emoji) BETWEEN 1 AND 16),
  avatar jsonb NOT NULL DEFAULT '{"model":"droid","color":"cyan","item":"none"}'::jsonb,
  sort_order bigserial NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.lab_statuses (
  day text NOT NULL CHECK (day ~ '^\d{4}-\d{2}-\d{2}$'),
  member_id text NOT NULL REFERENCES public.lab_members(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('here', 'coming', 'maybe', 'absent', 'left')),
  eta text CHECK (eta IS NULL OR eta ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 60),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (day, member_id)
);

INSERT INTO public.lab_members (id, name, emoji, avatar)
SELECT * FROM (VALUES
  ('a1000001', '田中', '🦉', '{"model":"droid","color":"cyan","item":"halo"}'::jsonb),
  ('a1000002', '佐藤', '🐧', '{"model":"neko","color":"gold","item":"jet"}'::jsonb),
  ('a1000003', '鈴木', '🦊', '{"model":"drone","color":"violet","item":"none"}'::jsonb),
  ('a1000004', '高橋', '🐸', '{"model":"mecha","color":"green","item":"sword"}'::jsonb)
) AS seed(id, name, emoji, avatar)
WHERE NOT EXISTS (SELECT 1 FROM public.lab_members);

ALTER TABLE public.lab_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lab_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lab_statuses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "lab_config_select" ON public.lab_config;
CREATE POLICY "lab_config_select" ON public.lab_config
  FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "lab_members_select" ON public.lab_members;
CREATE POLICY "lab_members_select" ON public.lab_members
  FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "lab_statuses_select" ON public.lab_statuses;
CREATE POLICY "lab_statuses_select" ON public.lab_statuses
  FOR SELECT TO anon, authenticated USING (true);

ALTER TABLE public.lab_config REPLICA IDENTITY FULL;
ALTER TABLE public.lab_members REPLICA IDENTITY FULL;
ALTER TABLE public.lab_statuses REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'lab_config'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.lab_config;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'lab_members'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.lab_members;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'lab_statuses'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.lab_statuses;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.lab_today_jst()
RETURNS text
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT to_char(now() AT TIME ZONE 'Asia/Tokyo', 'YYYY-MM-DD');
$$;

CREATE OR REPLACE FUNCTION public.lab_clean_avatar(p_avatar jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_model text := COALESCE(p_avatar->>'model', 'droid');
  v_color text := COALESCE(p_avatar->>'color', 'cyan');
  v_item  text := COALESCE(p_avatar->>'item', 'none');
BEGIN
  IF v_model NOT IN ('droid','neko','mecha','drone','slim','titan','usagi','ghost') THEN
    v_model := 'droid';
  END IF;
  IF v_color NOT IN ('cyan','gold','magenta','green','red','violet','orange','white') THEN
    v_color := 'cyan';
  END IF;
  IF v_item NOT IN ('none','halo','hat','jet','sword','flag') THEN
    v_item := 'none';
  END IF;
  RETURN jsonb_build_object('model', v_model, 'color', v_color, 'item', v_item);
END;
$$;

CREATE OR REPLACE FUNCTION public.lab_get_state()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today text := public.lab_today_jst();
  v_lab_name text;
  v_members jsonb;
  v_statuses jsonb;
BEGIN
  DELETE FROM public.lab_statuses WHERE day <> v_today;

  SELECT lab_name INTO v_lab_name FROM public.lab_config WHERE id = 1;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', m.id,
        'name', m.name,
        'emoji', m.emoji,
        'avatar', m.avatar
      ) ORDER BY m.sort_order ASC, m.created_at ASC
    ),
    '[]'::jsonb
  ) INTO v_members
  FROM public.lab_members m;

  SELECT COALESCE(
    jsonb_object_agg(
      s.member_id,
      jsonb_build_object(
        'status', s.status,
        'eta', s.eta,
        'note', s.note,
        'updatedAt', to_char(s.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      )
    ),
    '{}'::jsonb
  ) INTO v_statuses
  FROM public.lab_statuses s
  WHERE s.day = v_today;

  RETURN jsonb_build_object(
    'today', v_today,
    'now', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'adminRequired', false,
    'config', jsonb_build_object('labName', COALESCE(v_lab_name, '')),
    'members', v_members,
    'statuses', v_statuses
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.lab_set_status(
  p_member_id text,
  p_status text DEFAULT NULL,
  p_eta text DEFAULT NULL,
  p_note text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today text := public.lab_today_jst();
  v_eta text := NULL;
  v_note text := left(COALESCE(p_note, ''), 60);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.lab_members WHERE id = p_member_id) THEN
    RAISE EXCEPTION 'メンバーが見つかりません';
  END IF;

  DELETE FROM public.lab_statuses WHERE day <> v_today;

  IF p_status IS NULL OR p_status = 'undecided' THEN
    DELETE FROM public.lab_statuses WHERE day = v_today AND member_id = p_member_id;
    RETURN jsonb_build_object('ok', true);
  END IF;

  IF p_status NOT IN ('here', 'coming', 'maybe', 'absent', 'left') THEN
    RAISE EXCEPTION '不正なステータスです';
  END IF;

  IF p_status = 'coming' AND btrim(COALESCE(p_eta, '')) ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
    v_eta := btrim(p_eta);
  END IF;

  INSERT INTO public.lab_statuses (day, member_id, status, eta, note, updated_at)
  VALUES (v_today, p_member_id, p_status, v_eta, v_note, now())
  ON CONFLICT (day, member_id) DO UPDATE
    SET status = EXCLUDED.status,
        eta = EXCLUDED.eta,
        note = EXCLUDED.note,
        updated_at = now();

  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.lab_add_member(
  p_name text,
  p_emoji text DEFAULT '🙂',
  p_avatar jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id text;
  v_name text := left(btrim(COALESCE(p_name, '')), 20);
  v_emoji text := btrim(COALESCE(p_emoji, ''));
  v_avatar jsonb := public.lab_clean_avatar(COALESCE(p_avatar, '{}'::jsonb));
BEGIN
  IF v_name = '' THEN
    RAISE EXCEPTION '名前を入力してください';
  END IF;
  IF EXISTS (SELECT 1 FROM public.lab_members WHERE name = v_name) THEN
    RAISE EXCEPTION '同じ名前のメンバーがいます';
  END IF;
  IF (SELECT count(*) FROM public.lab_members) >= 60 THEN
    RAISE EXCEPTION 'メンバー数の上限です';
  END IF;
  IF v_emoji = '' OR char_length(v_emoji) > 16 OR v_emoji ~ '[<>"''&]' THEN
    v_emoji := '🙂';
  END IF;

  LOOP
    v_id := substr(md5(random()::text || clock_timestamp()::text), 1, 8);
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.lab_members WHERE id = v_id);
  END LOOP;

  INSERT INTO public.lab_members (id, name, emoji, avatar)
  VALUES (v_id, v_name, v_emoji, v_avatar);

  RETURN jsonb_build_object('id', v_id, 'name', v_name, 'emoji', v_emoji, 'avatar', v_avatar);
END;
$$;

CREATE OR REPLACE FUNCTION public.lab_update_member(
  p_id text,
  p_name text DEFAULT NULL,
  p_emoji text DEFAULT NULL,
  p_avatar jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cur public.lab_members%ROWTYPE;
  v_name text;
  v_emoji text;
  v_avatar jsonb;
BEGIN
  SELECT * INTO v_cur FROM public.lab_members WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'メンバーが見つかりません';
  END IF;

  v_name := v_cur.name;
  IF p_name IS NOT NULL THEN
    v_name := left(btrim(p_name), 20);
    IF v_name = '' THEN
      RAISE EXCEPTION '名前を入力してください';
    END IF;
    IF EXISTS (SELECT 1 FROM public.lab_members WHERE name = v_name AND id <> p_id) THEN
      RAISE EXCEPTION '同じ名前のメンバーがいます';
    END IF;
  END IF;

  v_emoji := v_cur.emoji;
  IF p_emoji IS NOT NULL AND btrim(p_emoji) <> '' AND char_length(btrim(p_emoji)) <= 16 AND btrim(p_emoji) !~ '[<>"''&]' THEN
    v_emoji := btrim(p_emoji);
  END IF;

  v_avatar := v_cur.avatar;
  IF p_avatar IS NOT NULL THEN
    v_avatar := public.lab_clean_avatar(p_avatar);
  END IF;

  UPDATE public.lab_members
     SET name = v_name,
         emoji = v_emoji,
         avatar = v_avatar
   WHERE id = p_id;

  RETURN jsonb_build_object('id', p_id, 'name', v_name, 'emoji', v_emoji, 'avatar', v_avatar);
END;
$$;

CREATE OR REPLACE FUNCTION public.lab_delete_member(p_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  DELETE FROM public.lab_members WHERE id = p_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'メンバーが見つかりません';
  END IF;
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.lab_set_config(p_lab_name text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name text := left(btrim(COALESCE(p_lab_name, '')), 30);
BEGIN
  INSERT INTO public.lab_config (id, lab_name, updated_at)
  VALUES (1, v_name, now())
  ON CONFLICT (id) DO UPDATE
    SET lab_name = EXCLUDED.lab_name,
        updated_at = now();
  RETURN jsonb_build_object('labName', v_name);
END;
$$;

CREATE OR REPLACE FUNCTION public.lab_clear_day()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  DELETE FROM public.lab_statuses;
  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.lab_import_backup(p_config jsonb, p_members jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_elem jsonb;
  v_name text;
  v_emoji text;
  v_id text;
  v_avatar jsonb;
  v_count int := 0;
  v_lab_name text := left(btrim(COALESCE(p_config->>'labName', '')), 30);
BEGIN
  IF p_members IS NULL OR jsonb_typeof(p_members) <> 'array' THEN
    RAISE EXCEPTION 'バックアップファイルの形式が正しくありません';
  END IF;

  CREATE TEMP TABLE tmp_import_members (
    id text PRIMARY KEY,
    name text UNIQUE,
    emoji text,
    avatar jsonb,
    ord int
  ) ON COMMIT DROP;

  FOR v_elem IN SELECT value FROM jsonb_array_elements(p_members) LIMIT 60 LOOP
    v_name := left(btrim(COALESCE(v_elem->>'name', '')), 20);
    IF v_name = '' OR EXISTS (SELECT 1 FROM tmp_import_members WHERE name = v_name) THEN
      CONTINUE;
    END IF;
    v_id := COALESCE(v_elem->>'id', '');
    IF v_id !~ '^[0-9a-f]{8}$' OR EXISTS (SELECT 1 FROM tmp_import_members WHERE id = v_id) THEN
      LOOP
        v_id := substr(md5(random()::text || clock_timestamp()::text), 1, 8);
        EXIT WHEN NOT EXISTS (SELECT 1 FROM tmp_import_members WHERE id = v_id);
      END LOOP;
    END IF;
    v_emoji := btrim(COALESCE(v_elem->>'emoji', ''));
    IF v_emoji = '' OR char_length(v_emoji) > 16 OR v_emoji ~ '[<>"''&]' THEN
      v_emoji := '🙂';
    END IF;
    v_avatar := public.lab_clean_avatar(COALESCE(v_elem->'avatar', '{}'::jsonb));
    v_count := v_count + 1;
    INSERT INTO tmp_import_members (id, name, emoji, avatar, ord)
    VALUES (v_id, v_name, v_emoji, v_avatar, v_count);
  END LOOP;

  IF v_count = 0 THEN
    RAISE EXCEPTION '有効なメンバーがいません';
  END IF;

  DELETE FROM public.lab_statuses;
  DELETE FROM public.lab_members;

  INSERT INTO public.lab_members (id, name, emoji, avatar)
  SELECT id, name, emoji, avatar FROM tmp_import_members ORDER BY ord ASC;

  INSERT INTO public.lab_config (id, lab_name, updated_at)
  VALUES (1, v_lab_name, now())
  ON CONFLICT (id) DO UPDATE
    SET lab_name = EXCLUDED.lab_name,
        updated_at = now();

  RETURN jsonb_build_object('ok', true, 'count', v_count);
END;
$$;

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT ON public.lab_config, public.lab_members, public.lab_statuses TO anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.lab_today_jst(),
  public.lab_clean_avatar(jsonb),
  public.lab_get_state(),
  public.lab_set_status(text, text, text, text),
  public.lab_add_member(text, text, jsonb),
  public.lab_update_member(text, text, text, jsonb),
  public.lab_delete_member(text),
  public.lab_set_config(text),
  public.lab_clear_day(),
  public.lab_import_backup(jsonb, jsonb)
TO anon, authenticated;

-- Daily hard reset at 15:00 UTC = 00:00 JST. This clears every member's status
-- independent of whether any browser is open; the next state is UNKNOWN for all.
CREATE EXTENSION IF NOT EXISTS pg_cron;
DO $$
DECLARE j record;
BEGIN
  FOR j IN SELECT jobid FROM cron.job WHERE jobname = 'lab-jst-midnight-unknown-reset' LOOP
    PERFORM cron.unschedule(j.jobid);
  END LOOP;
END $$;
SELECT cron.schedule(
  'lab-jst-midnight-unknown-reset',
  '0 15 * * *',
  'SELECT public.lab_clear_day();'
);

NOTIFY pgrst, 'reload schema';
