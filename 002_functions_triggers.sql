-- ============================================================================
-- بصمة أثر | رفيق الإنجاز اليومي
-- 002_functions_triggers.sql: الدوال الأمنية، احتساب النقاط بالخادم، التدقيق، والترحيل
-- مراجع ومُحصَّن أمنياً للتوافق مع PostgreSQL 17 و Supabase
-- ============================================================================

-- ============================================================================
-- 0. المخطط الأمني الداخلي المعزول (للمصادقة على السياقات الداخلية عبر HMAC)
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS internal_security;
REVOKE ALL ON SCHEMA internal_security FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS internal_security.hmac_keys (
  id SMALLINT PRIMARY KEY CHECK (id = 1),
  secret_key BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE internal_security.hmac_keys FROM PUBLIC, anon, authenticated;
ALTER TABLE internal_security.hmac_keys ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  SET LOCAL search_path = pg_catalog, public, extensions;
  INSERT INTO internal_security.hmac_keys (id, secret_key)
  VALUES (1, gen_random_bytes(32))
  ON CONFLICT (id) DO NOTHING;
END
$$;

-- التحقق من جلسة مسؤول قاعدة البيانات المباشرة (SQL Editor / service_role) وليس authenticated أو anon
CREATE OR REPLACE FUNCTION internal_security.is_trusted_dba_session()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
  SELECT
    auth.uid() IS NULL
    AND (
      pg_catalog.current_setting('role', true) = 'service_role'
      OR (
        pg_catalog.current_setting('role', true) IN ('none', 'postgres', 'supabase_admin')
        AND (
          session_user IN ('postgres', 'supabase_admin')
          OR EXISTS (
            SELECT 1
            FROM pg_catalog.pg_roles r
            WHERE r.rolname = session_user
              AND r.rolsuper = true
          )
        )
      )
    );
$$;

-- إصدار توكن HMAC مرتبط بالمعاملة الحالية، الجلسة، المستخدم، والنطاق المحدد
CREATE OR REPLACE FUNCTION internal_security.issue_context_token(p_scope TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
DECLARE
  v_key BYTEA;
  v_msg TEXT;
  v_sig TEXT;
BEGIN
  IF p_scope NOT IN ('migration_mode', 'bypass_profile_guard', 'allow_system_achievement', 'audit_internal') THEN
    RAISE EXCEPTION 'نطاق سياق داخلي غير صالح';
  END IF;

  SELECT secret_key INTO v_key FROM internal_security.hmac_keys WHERE id = 1;
  IF v_key IS NULL THEN
    RAISE EXCEPTION 'مفتاح التحقق الداخلي غير مهيأ';
  END IF;

  v_msg := pg_catalog.txid_current()::text
           || '|' || pg_catalog.pg_backend_pid()::text
           || '|' || COALESCE(auth.uid()::text, 'no_uid')
           || '|' || p_scope;

  v_sig := encode(hmac(convert_to(v_msg, 'UTF8'), v_key, 'sha256'), 'hex');
  PERFORM pg_catalog.set_config('app.ctx_sig_' || p_scope, v_sig, true);
END;
$$;

-- التحقق من صحة توكن HMAC للسياق الداخلي
CREATE OR REPLACE FUNCTION internal_security.verify_context_token(p_scope TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
DECLARE
  v_key BYTEA;
  v_actual TEXT;
  v_msg TEXT;
  v_expected TEXT;
BEGIN
  IF p_scope NOT IN ('migration_mode', 'bypass_profile_guard', 'allow_system_achievement', 'audit_internal') THEN
    RETURN false;
  END IF;

  v_actual := pg_catalog.current_setting('app.ctx_sig_' || p_scope, true);
  IF v_actual IS NULL OR v_actual = '' OR pg_catalog.octet_length(v_actual) <> 64 THEN
    RETURN false;
  END IF;

  SELECT secret_key INTO v_key FROM internal_security.hmac_keys WHERE id = 1;
  IF v_key IS NULL THEN
    RETURN false;
  END IF;

  v_msg := pg_catalog.txid_current()::text
           || '|' || pg_catalog.pg_backend_pid()::text
           || '|' || COALESCE(auth.uid()::text, 'no_uid')
           || '|' || p_scope;

  v_expected := encode(hmac(convert_to(v_msg, 'UTF8'), v_key, 'sha256'), 'hex');
  RETURN v_actual = v_expected;
END;
$$;

CREATE OR REPLACE FUNCTION internal_security.clear_context_token(p_scope TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
BEGIN
  IF p_scope IN ('migration_mode', 'bypass_profile_guard', 'allow_system_achievement', 'audit_internal') THEN
    PERFORM pg_catalog.set_config('app.ctx_sig_' || p_scope, '', true);
  END IF;
END;
$$;

-- دوال تحويل آمنة لبيانات الاستيراد والاستعادة (لا تنهار عند التواريخ أو القيم التالفة)
CREATE OR REPLACE FUNCTION internal_security.safe_date(p_val TEXT)
RETURNS DATE
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_val IS NULL OR btrim(p_val) !~ '^\d{4}-\d{2}-\d{2}$' THEN
    RETURN NULL;
  END IF;
  RETURN btrim(p_val)::date;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION internal_security.safe_timestamptz(p_val TEXT, p_default TIMESTAMPTZ DEFAULT now())
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
STABLE
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_val IS NULL OR btrim(p_val) = '' THEN
    RETURN p_default;
  END IF;
  RETURN btrim(p_val)::timestamptz;
EXCEPTION WHEN OTHERS THEN
  RETURN p_default;
END;
$$;

CREATE OR REPLACE FUNCTION internal_security.safe_int(p_val TEXT, p_default INT)
RETURNS INT
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_val IS NULL OR btrim(p_val) !~ '^-?\d{1,9}$' THEN
    RETURN p_default;
  END IF;
  RETURN btrim(p_val)::int;
EXCEPTION WHEN OTHERS THEN
  RETURN p_default;
END;
$$;

CREATE OR REPLACE FUNCTION internal_security.safe_bool(p_val TEXT, p_default BOOLEAN)
RETURNS BOOLEAN
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_val IS NULL OR lower(btrim(p_val)) NOT IN ('true', 'false', 't', 'f', '1', '0') THEN
    RETURN p_default;
  END IF;
  RETURN lower(btrim(p_val))::boolean;
EXCEPTION WHEN OTHERS THEN
  RETURN p_default;
END;
$$;

REVOKE ALL ON FUNCTION internal_security.is_trusted_dba_session() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION internal_security.issue_context_token(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION internal_security.verify_context_token(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION internal_security.clear_context_token(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION internal_security.safe_date(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION internal_security.safe_timestamptz(TEXT, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION internal_security.safe_int(TEXT, INT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION internal_security.safe_bool(TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 1. دوال استرجاع الهوية والصلاحية بأمان دون تكرار لا نهائي في RLS
-- ============================================================================
CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
  SELECT CASE
    WHEN auth.uid() IS NULL THEN NULL
    ELSE (SELECT p.role FROM public.profiles p WHERE p.id = auth.uid())
  END;
$$;

CREATE OR REPLACE FUNCTION public.current_user_team_id()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
  SELECT CASE
    WHEN auth.uid() IS NULL THEN NULL
    ELSE (SELECT p.team_id FROM public.profiles p WHERE p.id = auth.uid())
  END;
$$;

CREATE OR REPLACE FUNCTION public.is_approved_active_user()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
  SELECT CASE
    WHEN auth.uid() IS NULL THEN false
    ELSE COALESCE(
      (SELECT (p.active AND p.approval_status = 'approved') FROM public.profiles p WHERE p.id = auth.uid()),
      false
    )
  END;
$$;

CREATE OR REPLACE FUNCTION public.current_user_email()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
  SELECT CASE
    WHEN auth.uid() IS NULL THEN ''
    ELSE COALESCE(
      NULLIF(lower(btrim((SELECT p.email FROM public.profiles p WHERE p.id = auth.uid()))), ''),
      NULLIF(lower(btrim(auth.jwt() ->> 'email')), ''),
      ''
    )
  END;
$$;

-- التحقق المنطقي (Boolean فقط دون كشف أي أعمدة PII) من انتماء مستخدم لمجموعة القائد الحالي
CREATE OR REPLACE FUNCTION public.is_user_in_my_team(
  p_target_user_id UUID,
  p_require_active_approved BOOLEAN DEFAULT true
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
  SELECT CASE
    WHEN auth.uid() IS NULL OR p_target_user_id IS NULL THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.profiles actor
      JOIN public.profiles target ON target.id = p_target_user_id
      WHERE actor.id = auth.uid()
        AND actor.active = true
        AND actor.approval_status = 'approved'
        AND actor.role = 'leader'
        AND actor.team_id IS NOT NULL
        AND target.team_id IS NOT NULL
        AND target.team_id = actor.team_id
        AND target.role IN ('leader', 'member')
        AND (
          NOT p_require_active_approved
          OR (target.active = true AND target.approval_status = 'approved')
        )
    )
  END;
$$;

REVOKE ALL ON FUNCTION public.current_user_role() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.current_user_team_id() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.is_approved_active_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.current_user_email() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.is_user_in_my_team(UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_user_team_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_approved_active_user() TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_user_email() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_user_in_my_team(UUID, BOOLEAN) TO authenticated;

-- دوال المنطقة الزمنية المحلية الافتراضية (Asia/Aden لليمن مع دعم التخصيص من app_settings أو ملف العضو)
CREATE OR REPLACE FUNCTION public.app_local_timezone()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
  SELECT COALESCE(
    NULLIF(btrim((SELECT s.timezone FROM public.app_settings s WHERE s.id = 'default')), ''),
    'Asia/Aden'
  );
$$;

CREATE OR REPLACE FUNCTION public.app_local_today(p_timezone TEXT DEFAULT NULL)
RETURNS DATE
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
DECLARE
  v_tz TEXT;
BEGIN
  v_tz := COALESCE(
    NULLIF(btrim(p_timezone), ''),
    NULLIF(btrim((SELECT p.timezone FROM public.profiles p WHERE p.id = auth.uid())), ''),
    public.app_local_timezone(),
    'Asia/Aden'
  );

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = v_tz) THEN
    v_tz := 'Asia/Aden';
  END IF;

  RETURN (pg_catalog.now() AT TIME ZONE v_tz)::date;
END;
$$;

REVOKE ALL ON FUNCTION public.app_local_timezone() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_local_today(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_local_timezone() TO authenticated;
GRANT EXECUTE ON FUNCTION public.app_local_today(TEXT) TO authenticated;

-- ============================================================================
-- 2. إنشاء ملف شخصي عند التسجيل الذاتي في Supabase Auth (دائماً member + pending)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
DECLARE
  v_email TEXT;
  v_name TEXT;
  v_phone TEXT;
  v_req_team TEXT;
  v_tz TEXT;
BEGIN
  v_email := NULLIF(lower(btrim(COALESCE(NEW.email, ''))), '');

  -- منع فشل التسجيل عند غياب البريد الإلكتروني أو عدم صلاحيته، مع عدم إنشاء ملف غير صالح
  IF v_email IS NULL OR position('@' IN v_email) <= 1 THEN
    RETURN NEW;
  END IF;

  v_name := COALESCE(
    NULLIF(left(btrim(COALESCE(NEW.raw_user_meta_data ->> 'name', '')), 120), ''),
    NULLIF(left(split_part(v_email, '@', 1), 120), ''),
    'عضو جديد'
  );
  v_phone := left(btrim(COALESCE(NEW.raw_user_meta_data ->> 'phone', '')), 30);
  v_req_team := NULLIF(btrim(COALESCE(NEW.raw_user_meta_data ->> 'requested_team_id', '')), '');
  v_tz := NULLIF(btrim(COALESCE(NEW.raw_user_meta_data ->> 'timezone', '')), '');

  IF v_tz IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = v_tz) THEN
    v_tz := NULL;
  END IF;

  IF v_req_team IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.teams WHERE id = v_req_team) THEN
    v_req_team := NULL;
  END IF;

  INSERT INTO public.profiles (
    id, name, email, role, team_id, requested_team_id,
    approval_status, active, phone, timezone, joined_at
  ) VALUES (
    NEW.id,
    v_name,
    v_email,
    'member',
    NULL,
    v_req_team,
    'pending',
    false,
    v_phone,
    v_tz,
    public.app_local_today(v_tz)
  )
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_auth_user() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_auth_user();

-- ============================================================================
-- 3. حماية الأعمدة الحساسة في جدول profiles ضد التصعيد الذاتي للصلاحيات
-- ============================================================================
CREATE OR REPLACE FUNCTION public.guard_profile_privilege_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
DECLARE
  v_actor_uid UUID;
  v_actor_role TEXT;
  v_actor_active BOOLEAN;
  v_actor_team TEXT;
BEGIN
  -- السماح فقط عند سياق الترحيل الداخلي الموثق بـ HMAC أو جلسة DBA مباشرة موثوقة
  IF internal_security.verify_context_token('bypass_profile_guard')
     OR internal_security.is_trusted_dba_session() THEN
    RETURN NEW;
  END IF;

  v_actor_uid := auth.uid();
  IF v_actor_uid IS NULL THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول لتعديل بيانات الملف الشخصي';
  END IF;

  -- منع تغيير المعرّف أو تاريخ الإنشاء لأي مستخدم
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'لا يمكن تعديل المعرّف الثابت أو تاريخ إنشاء الحساب';
  END IF;

  SELECT role, (active AND approval_status = 'approved'), team_id
    INTO v_actor_role, v_actor_active, v_actor_team
  FROM public.profiles
  WHERE id = v_actor_uid;

  IF NOT FOUND OR NOT COALESCE(v_actor_active, false) THEN
    RAISE EXCEPTION 'الحساب غير نشط أو غير معتمد لإجراء التعديلات';
  END IF;

  IF NEW.timezone IS NOT NULL THEN
    NEW.timezone := NULLIF(btrim(NEW.timezone), '');
    IF NEW.timezone IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = NEW.timezone) THEN
      RAISE EXCEPTION 'المنطقة الزمنية المحددة غير صالحة';
    END IF;
  END IF;

  -- المدير النشط المعتمد يملك صلاحية إدارة الأدوار والمجموعات وحالات الاعتماد
  IF v_actor_role = 'admin' THEN
    IF OLD.id = v_actor_uid AND (NEW.role IS DISTINCT FROM 'admin' OR NEW.active IS DISTINCT FROM true OR NEW.approval_status IS DISTINCT FROM 'approved') THEN
      RAISE EXCEPTION 'لا يمكن للمدير النشط تخفيض صلاحيته أو تعطيل حسابه بنفسه';
    END IF;
    NEW.email := lower(btrim(NEW.email));
    IF NEW.email IS NULL OR position('@' IN NEW.email) <= 1 THEN
      RAISE EXCEPTION 'البريد الإلكتروني غير صالح';
    END IF;
    RETURN NEW;
  END IF;

  -- القائد المعتمد: يُسمح له فقط بتعديل leadership_nominated لأعضاء مجموعته (role = 'member')
  IF OLD.id <> v_actor_uid THEN
    IF v_actor_role = 'leader'
       AND v_actor_team IS NOT NULL
       AND OLD.team_id IS NOT NULL
       AND OLD.team_id = v_actor_team
       AND OLD.role = 'member'
       AND OLD.active = true
       AND OLD.approval_status = 'approved' THEN
      IF NEW.name IS DISTINCT FROM OLD.name
         OR NEW.email IS DISTINCT FROM OLD.email
         OR NEW.role IS DISTINCT FROM OLD.role
         OR NEW.team_id IS DISTINCT FROM OLD.team_id
         OR NEW.requested_team_id IS DISTINCT FROM OLD.requested_team_id
         OR NEW.approval_status IS DISTINCT FROM OLD.approval_status
         OR NEW.active IS DISTINCT FROM OLD.active
         OR NEW.phone IS DISTINCT FROM OLD.phone
         OR NEW.timezone IS DISTINCT FROM OLD.timezone
         OR NEW.daily_outreach IS DISTINCT FROM OLD.daily_outreach
         OR NEW.daily_follow_ups IS DISTINCT FROM OLD.daily_follow_ups
         OR NEW.weekly_presentations IS DISTINCT FROM OLD.weekly_presentations
         OR NEW.monthly_new_members IS DISTINCT FROM OLD.monthly_new_members
         OR NEW.joined_at IS DISTINCT FROM OLD.joined_at THEN
        RAISE EXCEPTION 'يحق لقائد الفريق ترشيح عضو مجموعته للقيادة فقط دون تعديل أي بيانات أو صلاحيات أخرى';
      END IF;
      RETURN NEW;
    END IF;

    RAISE EXCEPTION 'غير مصرح لك بتعديل بيانات أو صلاحيات عضو آخر';
  END IF;

  -- تعديل العضو أو القائد لملفه الشخصي فقط (الاسم، الجوال، المنطقة الزمنية، الأهداف الشخصية)
  IF NEW.role IS DISTINCT FROM OLD.role
     OR NEW.approval_status IS DISTINCT FROM OLD.approval_status
     OR NEW.active IS DISTINCT FROM OLD.active
     OR NEW.team_id IS DISTINCT FROM OLD.team_id
     OR NEW.requested_team_id IS DISTINCT FROM OLD.requested_team_id
     OR NEW.email IS DISTINCT FROM OLD.email
     OR NEW.leadership_nominated IS DISTINCT FROM OLD.leadership_nominated
     OR NEW.joined_at IS DISTINCT FROM OLD.joined_at THEN
    RAISE EXCEPTION 'غير مصرح لك بتعديل الصلاحية أو حالة الاعتماد أو المجموعة أو ترشيح القيادة';
  END IF;

  NEW.name := left(btrim(NEW.name), 120);
  IF NEW.name IS NULL OR NEW.name = '' THEN
    RAISE EXCEPTION 'الاسم لا يمكن أن يكون فارغاً';
  END IF;
  NEW.phone := left(btrim(COALESCE(NEW.phone, '')), 30);

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_profile_privilege_columns() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_profile_privileges ON public.profiles;
CREATE TRIGGER trg_guard_profile_privileges
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_profile_privilege_columns();

-- دالة آمنة ومقيدة لقائد الفريق لترشيح أو إلغاء ترشيح عضو نشط معتمد في مجموعته دون فتح جدول profiles المباشر
CREATE OR REPLACE FUNCTION public.leader_toggle_nomination(
  p_target_user_id UUID,
  p_nominated BOOLEAN
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_actor public.profiles%ROWTYPE;
  v_target public.profiles%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT public.is_approved_active_user() THEN
    RAISE EXCEPTION 'غير مصرح بتنفيذ هذا الإجراء';
  END IF;

  IF p_target_user_id IS NULL THEN
    RAISE EXCEPTION 'معرّف العضو مطلوب';
  END IF;

  SELECT * INTO v_actor FROM public.profiles WHERE id = v_uid;
  IF NOT FOUND OR NOT (v_actor.active AND v_actor.approval_status = 'approved') THEN
    RAISE EXCEPTION 'الحساب غير نشط أو غير معتمد';
  END IF;

  IF v_actor.role NOT IN ('leader', 'admin') THEN
    RAISE EXCEPTION 'ترشيح القيادة متاح لقائد الفريق أو مدير النظام فقط';
  END IF;

  SELECT * INTO v_target FROM public.profiles WHERE id = p_target_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'الحساب المستهدف غير موجود';
  END IF;

  IF v_target.role <> 'member' OR NOT (v_target.active AND v_target.approval_status = 'approved') THEN
    RAISE EXCEPTION 'يمكن ترشيح الأعضاء النشطين المعتمدين فقط';
  END IF;

  IF v_actor.role = 'leader' AND (v_actor.team_id IS NULL OR v_target.team_id IS DISTINCT FROM v_actor.team_id) THEN
    RAISE EXCEPTION 'لا يمكن ترشيح عضو خارج مجموعتك';
  END IF;

  PERFORM internal_security.issue_context_token('bypass_profile_guard');
  BEGIN
    UPDATE public.profiles
    SET leadership_nominated = COALESCE(p_nominated, false)
    WHERE id = p_target_user_id;
  EXCEPTION WHEN OTHERS THEN
    PERFORM internal_security.clear_context_token('bypass_profile_guard');
    RAISE;
  END;
  PERFORM internal_security.clear_context_token('bypass_profile_guard');

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.leader_toggle_nomination(UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.leader_toggle_nomination(UUID, BOOLEAN) TO authenticated;

-- حماية عمود created_by ومنشئ المهمة في جدول tasks ضد الانتحال أو التعديل
CREATE OR REPLACE FUNCTION public.guard_tasks_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
DECLARE
  v_uid UUID;
BEGIN
  IF internal_security.verify_context_token('migration_mode')
     OR internal_security.is_trusted_dba_session() THEN
    RETURN NEW;
  END IF;

  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول لإدارة المهام';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.created_by IS NULL THEN
      NEW.created_by := v_uid;
    ELSIF NEW.created_by IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'غير مصرح بانتحال هوية منشئ المهمة';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.created_by IS DISTINCT FROM OLD.created_by
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'لا يمكن تعديل معرّف المهمة أو منشئها أو تاريخ إنشائها';
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_tasks_integrity() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_tasks_integrity ON public.tasks;
CREATE TRIGGER trg_guard_tasks_integrity
  BEFORE INSERT OR UPDATE ON public.tasks
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_tasks_integrity();

-- فرض اتساق teams.leader_id مع profiles (role = 'leader', team_id, active, approval_status)
CREATE OR REPLACE FUNCTION public.guard_team_leader_consistency()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
BEGIN
  IF NEW.leader_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = NEW.leader_id
      AND p.active = true
      AND p.approval_status = 'approved'
      AND p.role = 'leader'
      AND p.team_id = NEW.id
  ) THEN
    RAISE EXCEPTION 'يجب أن يكون قائد المجموعة حساباً نشطاً ومعتمداً بدور قائد ومنتمياً لنفس المجموعة';
  END IF;

  -- لا يمكن لقائد واحد أن يكون قائداً رسمياً لمجموعتين في الوقت نفسه
  UPDATE public.teams
  SET leader_id = NULL
  WHERE leader_id = NEW.leader_id
    AND id <> NEW.id;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_team_leader_consistency() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_team_leader_consistency ON public.teams;
CREATE TRIGGER trg_guard_team_leader_consistency
  BEFORE INSERT OR UPDATE OF leader_id ON public.teams
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_team_leader_consistency();

-- إزالة ربط leader_id تلقائياً إذا تغير دور القائد أو مجموعته أو تعطّل حسابه
CREATE OR REPLACE FUNCTION public.sync_team_leader_on_profile_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
BEGIN
  IF OLD.role = 'leader' OR OLD.team_id IS NOT NULL THEN
    UPDATE public.teams t
    SET leader_id = NULL
    WHERE t.leader_id = NEW.id
      AND (
        NEW.role <> 'leader'
        OR NOT (NEW.active AND NEW.approval_status = 'approved')
        OR t.id IS DISTINCT FROM NEW.team_id
      );
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_team_leader_on_profile_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_sync_team_leader_on_profile_change ON public.profiles;
CREATE TRIGGER trg_sync_team_leader_on_profile_change
  AFTER UPDATE OF role, team_id, active, approval_status ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_team_leader_on_profile_change();

-- حماية سلامة الإعدادات العامة للتطبيق (اليمن، المنطقة الزمنية، العملة، الهوية)
CREATE OR REPLACE FUNCTION public.guard_app_settings_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
DECLARE
  v_uid UUID := auth.uid();
BEGIN
  IF NOT internal_security.verify_context_token('migration_mode')
     AND NOT internal_security.is_trusted_dba_session() THEN
    IF v_uid IS NULL
       OR public.current_user_role() <> 'admin'
       OR NOT public.is_approved_active_user() THEN
      RAISE EXCEPTION 'تعديل الإعدادات العامة متاح لمدير النظام المعتمد فقط';
    END IF;
  END IF;

  NEW.id := 'default';
  NEW.app_name := NULLIF(left(btrim(COALESCE(NEW.app_name, '')), 160), '');
  NEW.team_name := NULLIF(left(btrim(COALESCE(NEW.team_name, '')), 160), '');
  NEW.team_leader_name := NULLIF(left(btrim(COALESCE(NEW.team_leader_name, '')), 160), '');
  NEW.country_name := NULLIF(left(btrim(COALESCE(NEW.country_name, '')), 80), '');
  NEW.country_code := upper(left(btrim(COALESCE(NEW.country_code, 'YE')), 2));
  NEW.currency_name := NULLIF(left(btrim(COALESCE(NEW.currency_name, '')), 80), '');
  NEW.currency_code := upper(left(btrim(COALESCE(NEW.currency_code, 'YER')), 10));
  NEW.timezone := NULLIF(left(btrim(COALESCE(NEW.timezone, '')), 80), '');
  NEW.language_code := lower(btrim(COALESCE(NEW.language_code, 'ar')));
  NEW.direction := lower(btrim(COALESCE(NEW.direction, 'rtl')));
  NEW.date_locale := NULLIF(left(btrim(COALESCE(NEW.date_locale, 'ar-YE')), 30), '');

  IF NEW.app_name IS NULL OR NEW.team_name IS NULL OR NEW.team_leader_name IS NULL
     OR NEW.country_name IS NULL OR NEW.currency_name IS NULL OR NEW.timezone IS NULL OR NEW.date_locale IS NULL THEN
    RAISE EXCEPTION 'يجب استيفاء جميع حقول الهوية والإعدادات الإقليمية دون تركها فارغة';
  END IF;

  IF NEW.country_code !~ '^[A-Z]{2}$' THEN
    RAISE EXCEPTION 'رمز الدولة يجب أن يتكون من حرفين لاتينيين مثل YE';
  END IF;

  IF NEW.currency_code !~ '^[A-Z]{3,10}$' THEN
    RAISE EXCEPTION 'رمز العملة يجب أن يتكون من أحرف لاتينية قياسية مثل YER';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = NEW.timezone) THEN
    RAISE EXCEPTION 'المنطقة الزمنية غير صالحة؛ يرجى اختيار منطقة زمنية قياسية مثل Asia/Aden';
  END IF;

  IF NEW.language_code NOT IN ('ar', 'en') OR NEW.direction NOT IN ('rtl', 'ltr') THEN
    RAISE EXCEPTION 'إعداد اللغة أو اتجاه الواجهة غير صالح';
  END IF;

  NEW.updated_by := COALESCE(v_uid, NEW.updated_by);
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_app_settings_integrity() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_app_settings_integrity ON public.app_settings;
CREATE TRIGGER trg_guard_app_settings_integrity
  BEFORE INSERT OR UPDATE ON public.app_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_app_settings_integrity();

-- ============================================================================
-- 4. احتساب نقاط إتمام المهام داخل قاعدة البيانات ومزامنة الإنجازات
-- ============================================================================
CREATE OR REPLACE FUNCTION public.compute_task_completion_points()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
DECLARE
  v_task public.tasks%ROWTYPE;
  v_user public.profiles%ROWTYPE;
  v_actor_uid UUID;
  v_local_today DATE;
BEGIN
  -- مسار الترحيل الإداري الموثوق أو جلسة DBA
  IF internal_security.verify_context_token('migration_mode')
     OR internal_security.is_trusted_dba_session() THEN
    v_local_today := public.app_local_today(NULL);
    IF NEW.user_id IS NULL OR NEW.task_id IS NULL OR NEW.date_key IS NULL THEN
      RAISE EXCEPTION 'بيانات إتمام المهمة ناقصة';
    END IF;
    IF NEW.date_key < DATE '2024-01-01' OR NEW.date_key > (v_local_today + 1) THEN
      RAISE EXCEPTION 'تاريخ إتمام المهمة خارج النطاق المسموح';
    END IF;
    NEW.points_earned := GREATEST(0, LEAST(200, COALESCE(NEW.points_earned, 0)));
    NEW.note := left(btrim(COALESCE(NEW.note, '')), 500);
    RETURN NEW;
  END IF;

  v_actor_uid := auth.uid();
  IF v_actor_uid IS NULL OR NEW.user_id IS DISTINCT FROM v_actor_uid THEN
    RAISE EXCEPTION 'غير مصرح لك بتسجيل إتمام مهمة لحساب مستخدم آخر';
  END IF;

  SELECT * INTO v_user FROM public.profiles WHERE id = NEW.user_id;
  IF NOT FOUND OR NOT (v_user.active AND v_user.approval_status = 'approved') THEN
    RAISE EXCEPTION 'الحساب غير نشط أو بانتظار الاعتماد';
  END IF;

  v_local_today := public.app_local_today(v_user.timezone);

  SELECT * INTO v_task FROM public.tasks WHERE id = NEW.task_id;
  IF NOT FOUND OR NOT v_task.active THEN
    RAISE EXCEPTION 'المهمة غير موجودة أو غير مفعلة';
  END IF;

  IF v_task.scope = 'team' AND (v_user.team_id IS NULL OR v_task.target_team_id IS DISTINCT FROM v_user.team_id) THEN
    RAISE EXCEPTION 'هذه المهمة ليست موجهة لمجموعتك';
  ELSIF v_task.scope = 'member' AND v_task.target_user_id IS DISTINCT FROM NEW.user_id THEN
    RAISE EXCEPTION 'هذه المهمة ليست موجهة لحسابك';
  END IF;

  IF NEW.date_key IS NULL OR NEW.date_key < (v_local_today - 1) OR NEW.date_key > (v_local_today + 1) THEN
    RAISE EXCEPTION 'تاريخ الإتمام خارج النطاق المسموح لليوم الحالي';
  END IF;

  IF NOT v_task.is_recurring_daily
     AND (v_task.scheduled_date IS NULL OR NEW.date_key IS DISTINCT FROM v_task.scheduled_date) THEN
    RAISE EXCEPTION 'هذه المهمة مجدولة لتاريخ مختلف ولا يمكن إتمامها في هذا التاريخ';
  END IF;

  -- فرض النقاط حصرياً من جدول المهام في الخادم
  NEW.points_earned := v_task.points;
  NEW.note := left(btrim(COALESCE(NEW.note, '')), 500);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.compute_task_completion_points() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_compute_task_completion_points ON public.task_completions;
CREATE TRIGGER trg_compute_task_completion_points
  BEFORE INSERT ON public.task_completions
  FOR EACH ROW
  EXECUTE FUNCTION public.compute_task_completion_points();

CREATE OR REPLACE FUNCTION public.sync_achievement_on_completion()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
DECLARE
  v_task public.tasks%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.achievements WHERE source_completion_id = OLD.id;
    RETURN OLD;
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- أثناء وضع الترحيل الموثوق تُستورد الإنجازات عبر مسار الترحيل المخصص
    IF internal_security.verify_context_token('migration_mode') THEN
      RETURN NEW;
    END IF;

    SELECT * INTO v_task FROM public.tasks WHERE id = NEW.task_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'المهمة المرتبطة بالإنجاز غير موجودة';
    END IF;

    IF EXISTS (SELECT 1 FROM public.achievements WHERE source_completion_id = NEW.id) THEN
      RETURN NEW;
    END IF;

    PERFORM internal_security.issue_context_token('allow_system_achievement');
    BEGIN
      INSERT INTO public.achievements (
        id, user_id, source_completion_id, title, category,
        points, note, date_key, source, created_at
      ) VALUES (
        'ach_' || NEW.id,
        NEW.user_id,
        NEW.id,
        v_task.title,
        v_task.category,
        v_task.points,
        NEW.note,
        NEW.date_key,
        'task',
        NEW.completed_at
      )
      ON CONFLICT DO NOTHING;
    EXCEPTION WHEN OTHERS THEN
      PERFORM internal_security.clear_context_token('allow_system_achievement');
      RAISE;
    END;
    PERFORM internal_security.clear_context_token('allow_system_achievement');

    RETURN NEW;
  END IF;

  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_achievement_on_completion() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_sync_achievement_insert ON public.task_completions;
CREATE TRIGGER trg_sync_achievement_insert
  AFTER INSERT ON public.task_completions
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_achievement_on_completion();

DROP TRIGGER IF EXISTS trg_sync_achievement_delete ON public.task_completions;
CREATE TRIGGER trg_sync_achievement_delete
  AFTER DELETE ON public.task_completions
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_achievement_on_completion();

-- دالة آمنة تسمح للعضو/القائد المعتمد بالتراجع عن إتمام مهمة لليوم الحالي فقط (مع حذف الإنجاز المرتبط عبر التريغر)
CREATE OR REPLACE FUNCTION public.undo_my_today_task_completion(
  p_task_id TEXT,
  p_date_key DATE DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_app_today DATE := public.app_local_today(public.app_local_timezone());
  v_user_today DATE := public.app_local_today(NULL);
  v_target_date DATE;
BEGIN
  IF v_uid IS NULL OR NOT public.is_approved_active_user() THEN
    RAISE EXCEPTION 'الحساب غير نشط أو غير معتمد';
  END IF;

  IF NULLIF(btrim(COALESCE(p_task_id, '')), '') IS NULL THEN
    RAISE EXCEPTION 'معرّف المهمة مطلوب';
  END IF;

  v_target_date := COALESCE(p_date_key, v_user_today);
  IF v_target_date IS NULL OR (v_target_date <> v_app_today AND v_target_date <> v_user_today) THEN
    RAISE EXCEPTION 'يُسمح بالتراجع عن إتمام مهام اليوم الحالي فقط';
  END IF;

  DELETE FROM public.task_completions
  WHERE task_id = p_task_id
    AND user_id = v_uid
    AND date_key = v_target_date;

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.undo_my_today_task_completion(TEXT, DATE) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.undo_my_today_task_completion(TEXT, DATE) TO authenticated;

-- ============================================================================
-- 5. احتساب نقاط الإنجازات الميدانية ومنع التجاوز المتزامن وتلاعب النقاط
-- ============================================================================
CREATE OR REPLACE FUNCTION public.compute_manual_achievement_points()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
DECLARE
  v_type public.achievement_types%ROWTYPE;
  v_user public.profiles%ROWTYPE;
  v_today_count INTEGER;
  v_actor_uid UUID;
  v_local_today DATE;
BEGIN
  -- 1) مزامنة النظام التلقائية عند إتمام مهمة (يتطلب توكن HMAC + عمق محفز + إتمام مهمة فعلي)
  IF internal_security.verify_context_token('allow_system_achievement')
     AND pg_catalog.pg_trigger_depth() >= 2
     AND NEW.source = 'task'
     AND NEW.source_completion_id IS NOT NULL THEN
    IF EXISTS (
      SELECT 1
      FROM public.task_completions tc
      JOIN public.tasks t ON t.id = tc.task_id
      WHERE tc.id = NEW.source_completion_id
        AND tc.user_id = NEW.user_id
        AND tc.date_key = NEW.date_key
        AND NEW.points = t.points
    ) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'بيانات مزامنة إنجاز المهمة غير متطابقة';
  END IF;

  -- 2) مسار الترحيل الموثوق أو جلسة DBA
  IF internal_security.verify_context_token('migration_mode')
     OR internal_security.is_trusted_dba_session() THEN
    v_local_today := public.app_local_today(NULL);
    IF NEW.user_id IS NULL OR NEW.date_key IS NULL THEN
      RAISE EXCEPTION 'بيانات الإنجاز المرحّل ناقصة';
    END IF;
    IF NEW.date_key < DATE '2024-01-01' OR NEW.date_key > (v_local_today + 1) THEN
      RAISE EXCEPTION 'تاريخ الإنجاز خارج النطاق المسموح';
    END IF;
    NEW.points := GREATEST(0, LEAST(200, COALESCE(NEW.points, 0)));
    NEW.note := left(btrim(COALESCE(NEW.note, '')), 500);
    RETURN NEW;
  END IF;

  -- 3) توثيق إنجاز ميداني يدوي من العضو المعتمد لحسابه فقط
  v_actor_uid := auth.uid();
  IF v_actor_uid IS NULL OR NEW.user_id IS DISTINCT FROM v_actor_uid THEN
    RAISE EXCEPTION 'غير مصرح لك بتسجيل إنجاز لحساب مستخدم آخر';
  END IF;

  SELECT * INTO v_user FROM public.profiles WHERE id = NEW.user_id;
  IF NOT FOUND OR NOT (v_user.active AND v_user.approval_status = 'approved') THEN
    RAISE EXCEPTION 'الحساب غير نشط أو بانتظار الاعتماد';
  END IF;

  v_local_today := public.app_local_today(v_user.timezone);

  IF NEW.source <> 'manual' THEN
    RAISE EXCEPTION 'لا يمكن إنشاء هذا النوع من الإنجازات مباشرة من الواجهة';
  END IF;

  IF NEW.achievement_type_id IS NULL THEN
    RAISE EXCEPTION 'يجب اختيار نوع الإنجاز الميداني المعتمد';
  END IF;

  IF NEW.date_key IS NULL OR NEW.date_key < (v_local_today - 1) OR NEW.date_key > (v_local_today + 1) THEN
    RAISE EXCEPTION 'تاريخ الإنجاز خارج النطاق المسموح لليوم الحالي';
  END IF;

  SELECT * INTO v_type
  FROM public.achievement_types
  WHERE id = NEW.achievement_type_id AND active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'نوع الإنجاز الميداني غير موجود أو غير مفعل';
  END IF;

  -- قفل استشاري على مستوى المعاملة لمنع تجاوز الحد اليومي عبر الطلبات المتزامنة
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('ach_daily_limit:' || NEW.user_id::text || ':' || NEW.date_key::text, 0)
  );

  SELECT count(*) INTO v_today_count
  FROM public.achievements
  WHERE user_id = NEW.user_id AND date_key = NEW.date_key AND source = 'manual';

  IF v_today_count >= 5 THEN
    RAISE EXCEPTION 'تم بلوغ الحد اليومي لتسجيل الإنجازات الميدانية الإضافية (5 يومياً)';
  END IF;

  -- فرض النقاط والتصنيف من الخادم
  NEW.points := v_type.points;
  NEW.category := 'milestone';
  NEW.source_completion_id := NULL;
  NEW.legacy_fingerprint := NULL;
  NEW.title := COALESCE(NULLIF(left(btrim(COALESCE(NEW.title, '')), 160), ''), v_type.title);
  NEW.note := left(btrim(COALESCE(NEW.note, '')), 500);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.compute_manual_achievement_points() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_compute_manual_achievement_points ON public.achievements;
CREATE TRIGGER trg_compute_manual_achievement_points
  BEFORE INSERT ON public.achievements
  FOR EACH ROW
  EXECUTE FUNCTION public.compute_manual_achievement_points();

-- منع التلاعب بالنقاط بعد التسجيل مع إتاحة عمليات النظام (ON DELETE SET NULL) وصيانة المدير المحدودة
CREATE OR REPLACE FUNCTION public.prevent_points_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
DECLARE
  v_actor_uid UUID;
  v_is_admin BOOLEAN := false;
BEGIN
  -- السماح لعمليات DBA الموثوقة أو مسار الترحيل الموثوق
  IF internal_security.is_trusted_dba_session()
     OR internal_security.verify_context_token('migration_mode') THEN
    RETURN NEW;
  END IF;

  -- السماح بتفريغ achievement_type_id تلقائياً عبر قيد ON DELETE SET NULL دون تغيير النقاط
  IF TG_TABLE_NAME = 'achievements'
     AND OLD.achievement_type_id IS NOT NULL
     AND NEW.achievement_type_id IS NULL
     AND NEW.id IS NOT DISTINCT FROM OLD.id
     AND NEW.user_id IS NOT DISTINCT FROM OLD.user_id
     AND NEW.source_completion_id IS NOT DISTINCT FROM OLD.source_completion_id
     AND NEW.title IS NOT DISTINCT FROM OLD.title
     AND NEW.category IS NOT DISTINCT FROM OLD.category
     AND NEW.points IS NOT DISTINCT FROM OLD.points
     AND NEW.note IS NOT DISTINCT FROM OLD.note
     AND NEW.date_key IS NOT DISTINCT FROM OLD.date_key
     AND NEW.source IS NOT DISTINCT FROM OLD.source
     AND NEW.legacy_fingerprint IS NOT DISTINCT FROM OLD.legacy_fingerprint
     AND NEW.created_at IS NOT DISTINCT FROM OLD.created_at THEN
    RETURN NEW;
  END IF;

  -- السماح للمدير النشط المعتمد بتعديل الملاحظة الوصفية فقط مع بقاء النقاط والهوية ثابتة
  v_actor_uid := auth.uid();
  IF v_actor_uid IS NOT NULL THEN
    SELECT (role = 'admin' AND active AND approval_status = 'approved')
      INTO v_is_admin
    FROM public.profiles
    WHERE id = v_actor_uid;
  END IF;

  IF COALESCE(v_is_admin, false) THEN
    IF TG_TABLE_NAME = 'task_completions'
       AND NEW.id IS NOT DISTINCT FROM OLD.id
       AND NEW.task_id IS NOT DISTINCT FROM OLD.task_id
       AND NEW.user_id IS NOT DISTINCT FROM OLD.user_id
       AND NEW.date_key IS NOT DISTINCT FROM OLD.date_key
       AND NEW.points_earned IS NOT DISTINCT FROM OLD.points_earned
       AND NEW.completed_at IS NOT DISTINCT FROM OLD.completed_at THEN
      NEW.note := left(btrim(COALESCE(NEW.note, '')), 500);
      RETURN NEW;
    ELSIF TG_TABLE_NAME = 'achievements'
       AND NEW.id IS NOT DISTINCT FROM OLD.id
       AND NEW.user_id IS NOT DISTINCT FROM OLD.user_id
       AND NEW.achievement_type_id IS NOT DISTINCT FROM OLD.achievement_type_id
       AND NEW.source_completion_id IS NOT DISTINCT FROM OLD.source_completion_id
       AND NEW.title IS NOT DISTINCT FROM OLD.title
       AND NEW.category IS NOT DISTINCT FROM OLD.category
       AND NEW.points IS NOT DISTINCT FROM OLD.points
       AND NEW.date_key IS NOT DISTINCT FROM OLD.date_key
       AND NEW.source IS NOT DISTINCT FROM OLD.source
       AND NEW.legacy_fingerprint IS NOT DISTINCT FROM OLD.legacy_fingerprint
       AND NEW.created_at IS NOT DISTINCT FROM OLD.created_at THEN
      NEW.note := left(btrim(COALESCE(NEW.note, '')), 500);
      RETURN NEW;
    END IF;
  END IF;

  RAISE EXCEPTION 'لا يُسمح بتعديل سجلات النقاط أو الإنجازات بعد تسجيلها';
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_points_mutation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_prevent_completion_update ON public.task_completions;
CREATE TRIGGER trg_prevent_completion_update
  BEFORE UPDATE ON public.task_completions
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_points_mutation();

DROP TRIGGER IF EXISTS trg_prevent_achievement_update ON public.achievements;
CREATE TRIGGER trg_prevent_achievement_update
  BEFORE UPDATE ON public.achievements
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_points_mutation();

-- ============================================================================
-- 6. حماية سجل التدقيق الإداري وتأمين دالة الكتابة فيه
-- ============================================================================
CREATE OR REPLACE FUNCTION public.prevent_audit_log_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'سجل التدقيق الإداري محمي للقراءة فقط ولا يمكن تعديله أو حذفه';
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_audit_log_mutation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_prevent_audit_mutation ON public.admin_audit_logs;
CREATE TRIGGER trg_prevent_audit_mutation
  BEFORE UPDATE OR DELETE ON public.admin_audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_audit_log_mutation();

CREATE OR REPLACE FUNCTION public.write_audit_log(
  p_action_type TEXT,
  p_target_table TEXT,
  p_target_id TEXT,
  p_summary TEXT,
  p_before JSONB DEFAULT NULL,
  p_after JSONB DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
DECLARE
  v_actor_id UUID;
  v_actor_name TEXT;
BEGIN
  -- منع الاستدعاء المباشر من خارج المحفزات أو الدوال الداخلية الموثوقة
  IF pg_catalog.pg_trigger_depth() = 0
     AND NOT internal_security.verify_context_token('audit_internal')
     AND NOT internal_security.is_trusted_dba_session() THEN
    RAISE EXCEPTION 'غير مصرح باستدعاء سجل التدقيق مباشرة';
  END IF;

  v_actor_id := auth.uid();
  IF v_actor_id IS NOT NULL THEN
    SELECT name INTO v_actor_name FROM public.profiles WHERE id = v_actor_id;
  END IF;
  v_actor_name := COALESCE(NULLIF(btrim(v_actor_name), ''), 'مسؤول قاعدة البيانات');

  INSERT INTO public.admin_audit_logs (
    actor_id, actor_name, action_type, target_table, target_id, summary, before_data, after_data
  ) VALUES (
    v_actor_id,
    v_actor_name,
    left(btrim(COALESCE(p_action_type, 'unknown')), 80),
    left(btrim(COALESCE(p_target_table, 'unknown')), 80),
    left(COALESCE(p_target_id, ''), 120),
    left(COALESCE(p_summary, ''), 500),
    p_before,
    p_after
  );
END;
$$;

-- سحب كافة صلاحيات التنفيذ على write_audit_log من جميع المستخدمين العاديين والمجهولين
REVOKE ALL ON FUNCTION public.write_audit_log(TEXT, TEXT, TEXT, TEXT, JSONB, JSONB) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.audit_profile_admin_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
BEGIN
  IF NEW.role IS DISTINCT FROM OLD.role
     OR NEW.team_id IS DISTINCT FROM OLD.team_id
     OR NEW.approval_status IS DISTINCT FROM OLD.approval_status
     OR NEW.active IS DISTINCT FROM OLD.active
     OR NEW.leadership_nominated IS DISTINCT FROM OLD.leadership_nominated
     OR NEW.email IS DISTINCT FROM OLD.email THEN
    PERFORM public.write_audit_log(
      'profile_admin_update',
      'profiles',
      NEW.id::text,
      format('تحديث صلاحية/حالة العضو %s', NEW.name),
      jsonb_build_object(
        'role', OLD.role,
        'team_id', OLD.team_id,
        'approval_status', OLD.approval_status,
        'active', OLD.active,
        'leadership_nominated', OLD.leadership_nominated,
        'email', OLD.email
      ),
      jsonb_build_object(
        'role', NEW.role,
        'team_id', NEW.team_id,
        'approval_status', NEW.approval_status,
        'active', NEW.active,
        'leadership_nominated', NEW.leadership_nominated,
        'email', NEW.email
      )
    );
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.audit_profile_admin_changes() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_audit_profile_changes ON public.profiles;
CREATE TRIGGER trg_audit_profile_changes
  AFTER UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.audit_profile_admin_changes();

CREATE OR REPLACE FUNCTION public.audit_teams_and_tasks_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
DECLARE
  v_id TEXT;
  v_title TEXT;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_id := OLD.id::text;
    v_title := COALESCE(to_jsonb(OLD) ->> 'name', to_jsonb(OLD) ->> 'title', to_jsonb(OLD) ->> 'app_name', v_id);
    PERFORM public.write_audit_log('delete_' || TG_TABLE_NAME, TG_TABLE_NAME, v_id, format('حذف سجل: %s', v_title), to_jsonb(OLD), NULL);
    RETURN OLD;
  ELSIF TG_OP = 'UPDATE' THEN
    v_id := NEW.id::text;
    v_title := COALESCE(to_jsonb(NEW) ->> 'name', to_jsonb(NEW) ->> 'title', to_jsonb(NEW) ->> 'app_name', v_id);
    PERFORM public.write_audit_log('update_' || TG_TABLE_NAME, TG_TABLE_NAME, v_id, format('تحديث سجل: %s', v_title), to_jsonb(OLD), to_jsonb(NEW));
    RETURN NEW;
  ELSIF TG_OP = 'INSERT' THEN
    v_id := NEW.id::text;
    v_title := COALESCE(to_jsonb(NEW) ->> 'name', to_jsonb(NEW) ->> 'title', to_jsonb(NEW) ->> 'app_name', v_id);
    PERFORM public.write_audit_log('create_' || TG_TABLE_NAME, TG_TABLE_NAME, v_id, format('إنشاء سجل: %s', v_title), NULL, to_jsonb(NEW));
    RETURN NEW;
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.audit_teams_and_tasks_changes() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_audit_teams ON public.teams;
CREATE TRIGGER trg_audit_teams
  AFTER INSERT OR UPDATE OR DELETE ON public.teams
  FOR EACH ROW
  EXECUTE FUNCTION public.audit_teams_and_tasks_changes();

DROP TRIGGER IF EXISTS trg_audit_tasks ON public.tasks;
CREATE TRIGGER trg_audit_tasks
  AFTER INSERT OR UPDATE OR DELETE ON public.tasks
  FOR EACH ROW
  EXECUTE FUNCTION public.audit_teams_and_tasks_changes();

DROP TRIGGER IF EXISTS trg_audit_achievement_types ON public.achievement_types;
CREATE TRIGGER trg_audit_achievement_types
  AFTER INSERT OR UPDATE OR DELETE ON public.achievement_types
  FOR EACH ROW
  EXECUTE FUNCTION public.audit_teams_and_tasks_changes();

DROP TRIGGER IF EXISTS trg_audit_app_settings ON public.app_settings;
CREATE TRIGGER trg_audit_app_settings
  AFTER INSERT OR UPDATE ON public.app_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.audit_teams_and_tasks_changes();

-- ============================================================================
-- 7. ربط السجلات المرحلة للعضو عند اعتماده مع قفل الصف لمنع التنافس المتزامن
-- ============================================================================
CREATE OR REPLACE FUNCTION public.claim_my_legacy_snapshot()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_email TEXT := public.current_user_email();
  v_user public.profiles%ROWTYPE;
  v_snap public.legacy_import_snapshots%ROWTYPE;
  v_item JSONB;
  v_task public.tasks%ROWTYPE;
  v_date_str TEXT;
  v_date_key DATE;
  v_local_today DATE;
  v_title TEXT;
  v_cat TEXT;
  v_day_ach_count INT;
  v_total_migrated_count INT;
  v_imported_comp INT := 0;
  v_imported_ach INT := 0;
  v_fp TEXT;
BEGIN
  IF v_uid IS NULL OR NOT public.is_approved_active_user() THEN
    RAISE EXCEPTION 'الحساب غير معتمد بعد';
  END IF;

  IF v_email IS NULL OR v_email = '' THEN
    RAISE EXCEPTION 'تعذر التحقق من البريد الإلكتروني للحساب';
  END IF;

  SELECT * INTO v_user FROM public.profiles WHERE id = v_uid;
  IF NOT FOUND OR NOT (v_user.active AND v_user.approval_status = 'approved') THEN
    RAISE EXCEPTION 'الحساب غير نشط أو غير معتمد';
  END IF;

  v_local_today := public.app_local_today(v_user.timezone);

  -- قفل الصف فورياً لمنع المطالبة المتزامنة من أكثر من طلب
  SELECT * INTO v_snap
  FROM public.legacy_import_snapshots
  WHERE lower(legacy_email) = v_email AND claimed_by IS NULL
  ORDER BY id ASC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('claimed', false, 'completions', 0, 'achievements', 0);
  END IF;

  SELECT count(*) INTO v_total_migrated_count
  FROM public.achievements
  WHERE user_id = v_uid AND source = 'migrated_legacy';

  PERFORM internal_security.issue_context_token('migration_mode');
  BEGIN
    IF jsonb_typeof(v_snap.completions_payload) = 'array' THEN
      FOR v_item IN SELECT * FROM jsonb_array_elements(v_snap.completions_payload) LIMIT 1000
      LOOP
        IF jsonb_typeof(v_item) <> 'object' THEN
          CONTINUE;
        END IF;
        v_date_str := COALESCE(v_item ->> 'dateKey', v_item ->> 'date_key', '');
        v_date_key := internal_security.safe_date(v_date_str);
        IF v_date_key IS NOT NULL AND v_date_key BETWEEN DATE '2024-01-01' AND (v_local_today + 1) THEN
          SELECT * INTO v_task
          FROM public.tasks
          WHERE id = COALESCE(v_item ->> 'taskId', v_item ->> 'task_id', '')
            AND active = true;

          IF FOUND AND (
            v_task.scope = 'unified'
            OR (v_task.scope = 'team' AND v_user.team_id IS NOT NULL AND v_task.target_team_id = v_user.team_id)
            OR (v_task.scope = 'member' AND v_task.target_user_id = v_uid)
          ) AND (
            v_task.is_recurring_daily
            OR (v_task.scheduled_date IS NOT NULL AND v_date_key = v_task.scheduled_date)
          ) THEN
            INSERT INTO public.task_completions (id, task_id, user_id, date_key, points_earned, note, completed_at)
            VALUES (
              'migc_' || substr(md5(v_task.id || '|' || v_uid::text || '|' || v_date_key::text), 1, 16),
              v_task.id,
              v_uid,
              v_date_key,
              LEAST(v_task.points, GREATEST(0, internal_security.safe_int(COALESCE(v_item ->> 'pointsEarned', v_item ->> 'points_earned'), v_task.points))),
              left(btrim(COALESCE(v_item ->> 'note', '')), 500),
              internal_security.safe_timestamptz(COALESCE(v_item ->> 'completedAt', v_item ->> 'completed_at'), now())
            )
            ON CONFLICT DO NOTHING;
            IF FOUND THEN v_imported_comp := v_imported_comp + 1; END IF;
          END IF;
        END IF;
      END LOOP;
    END IF;

    IF jsonb_typeof(v_snap.achievements_payload) = 'array' THEN
      FOR v_item IN SELECT * FROM jsonb_array_elements(v_snap.achievements_payload) LIMIT 1000
      LOOP
        IF jsonb_typeof(v_item) <> 'object' THEN
          CONTINUE;
        END IF;
        IF COALESCE(v_item ->> 'source', '') = 'task' THEN
          CONTINUE;
        END IF;
        IF v_total_migrated_count >= 500 THEN
          EXIT;
        END IF;

        v_date_str := COALESCE(v_item ->> 'dateKey', v_item ->> 'date_key', '');
        v_date_key := internal_security.safe_date(v_date_str);
        v_title := left(btrim(COALESCE(v_item ->> 'title', 'إنجاز مرحّل')), 160);
        v_cat := CASE
          WHEN (v_item ->> 'category') IN ('sales','followup','training','leadership','milestone') THEN v_item ->> 'category'
          ELSE 'milestone'
        END;

        IF v_date_key IS NOT NULL AND v_title <> '' AND v_date_key BETWEEN DATE '2024-01-01' AND (v_local_today + 1) THEN
          SELECT count(*) INTO v_day_ach_count
          FROM public.achievements
          WHERE user_id = v_uid AND date_key = v_date_key AND source = 'migrated_legacy';
          IF v_day_ach_count >= 10 THEN
            CONTINUE;
          END IF;

          v_fp := encode(digest(lower(v_title) || '|' || v_date_key::text || '|' || v_cat, 'sha256'), 'hex');
          INSERT INTO public.achievements (
            id, user_id, title, category, points, note, date_key, source, legacy_fingerprint, created_at
          ) VALUES (
            'mig_ach_' || substr(v_fp, 1, 12) || '_' || substr(v_uid::text, 1, 6),
            v_uid,
            v_title,
            v_cat,
            GREATEST(0, LEAST(200, internal_security.safe_int(v_item ->> 'points', 10))),
            left(btrim(COALESCE(v_item ->> 'note', '')), 500),
            v_date_key,
            'migrated_legacy',
            v_fp,
            internal_security.safe_timestamptz(COALESCE(v_item ->> 'createdAt', v_item ->> 'created_at'), now())
          )
          ON CONFLICT DO NOTHING;
          IF FOUND THEN
            v_imported_ach := v_imported_ach + 1;
            v_total_migrated_count := v_total_migrated_count + 1;
          END IF;
        END IF;
      END LOOP;
    END IF;

    UPDATE public.legacy_import_snapshots
    SET claimed_by = v_uid, claimed_at = now()
    WHERE id = v_snap.id AND claimed_by IS NULL;
  EXCEPTION WHEN OTHERS THEN
    PERFORM internal_security.clear_context_token('migration_mode');
    RAISE;
  END;

  PERFORM internal_security.clear_context_token('migration_mode');
  RETURN jsonb_build_object('claimed', true, 'completions', v_imported_comp, 'achievements', v_imported_ach);
END;
$$;

REVOKE ALL ON FUNCTION public.claim_my_legacy_snapshot() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_my_legacy_snapshot() TO authenticated;

-- ============================================================================
-- 8. ترحيل النسخة الاحتياطية الشخصية مع التحقق الصارم من البنية والنطاق والحدود
-- ============================================================================
CREATE OR REPLACE FUNCTION public.import_my_personal_backup(p_backup JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_email TEXT := public.current_user_email();
  v_user public.profiles%ROWTYPE;
  v_matched_legacy_id TEXT;
  v_match_count INT := 0;
  v_item JSONB;
  v_task public.tasks%ROWTYPE;
  v_atype public.achievement_types%ROWTYPE;
  v_date_str TEXT;
  v_date_key DATE;
  v_local_today DATE;
  v_title TEXT;
  v_cat TEXT;
  v_points INT;
  v_day_ach_count INT;
  v_total_migrated_count INT;
  v_comp_count INT := 0;
  v_ach_count INT := 0;
  v_fp TEXT;
BEGIN
  IF v_uid IS NULL OR NOT public.is_approved_active_user() THEN
    RAISE EXCEPTION 'يجب اعتماد الحساب أولاً قبل استيراد السجلات الشخصية';
  END IF;

  IF v_email IS NULL OR v_email = '' THEN
    RAISE EXCEPTION 'تعذر التحقق من البريد الإلكتروني للحساب';
  END IF;

  SELECT * INTO v_user FROM public.profiles WHERE id = v_uid;
  IF NOT FOUND OR NOT (v_user.active AND v_user.approval_status = 'approved') OR lower(btrim(v_user.email)) <> v_email THEN
    RAISE EXCEPTION 'ملف العضو غير صالح أو البريد غير متطابق';
  END IF;

  v_local_today := public.app_local_today(v_user.timezone);

  -- التحقق الصارم من بنية JSON وحدود الحجم
  IF p_backup IS NULL OR jsonb_typeof(p_backup) <> 'object' THEN
    RAISE EXCEPTION 'صيغة ملف النسخة الاحتياطية غير صالحة';
  END IF;

  IF NOT (p_backup ? 'users') OR jsonb_typeof(p_backup -> 'users') <> 'array' THEN
    RAISE EXCEPTION 'النسخة الاحتياطية تفتقد قائمة المستخدمين';
  END IF;

  IF jsonb_typeof(COALESCE(p_backup -> 'completions', '[]'::jsonb)) <> 'array'
     OR jsonb_typeof(COALESCE(p_backup -> 'achievements', '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'بنية الإتمامات أو الإنجازات في النسخة الاحتياطية غير صالحة';
  END IF;

  IF jsonb_array_length(p_backup -> 'users') > 500
     OR jsonb_array_length(COALESCE(p_backup -> 'completions', '[]'::jsonb)) > 500
     OR jsonb_array_length(COALESCE(p_backup -> 'achievements', '[]'::jsonb)) > 500 THEN
    RAISE EXCEPTION 'حجم النسخة الاحتياطية الشخصية يتجاوز الحد الأقصى المسموح (500 سجل لكل قسم)';
  END IF;

  -- مطابقة وحيدة بالبريد الإلكتروني مع التأكد من سلامة السجل
  SELECT count(*), min(NULLIF(btrim(u ->> 'id'), ''))
    INTO v_match_count, v_matched_legacy_id
  FROM jsonb_array_elements(p_backup -> 'users') AS u
  WHERE jsonb_typeof(u) = 'object'
    AND lower(btrim(COALESCE(u ->> 'email', ''))) = v_email;

  IF v_match_count <> 1 OR v_matched_legacy_id IS NULL THEN
    RAISE EXCEPTION 'تعذر التحقق من ملكية الملف: يجب وجود سجل وحيد مطابق لبريد حسابك الإلكتروني';
  END IF;

  -- قفل استشاري لمنع تكرار الاستيراد المتزامن لنفس الحساب
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('personal_import:' || v_uid::text, 0)
  );

  SELECT count(*) INTO v_total_migrated_count
  FROM public.achievements
  WHERE user_id = v_uid AND source = 'migrated_legacy';

  PERFORM internal_security.issue_context_token('migration_mode');
  PERFORM internal_security.issue_context_token('audit_internal');

  BEGIN
    -- 1) استيراد إتمامات المهام مع فرض أهلية المهمة ونقاط الخادم الحقيقية
    FOR v_item IN
      SELECT c FROM jsonb_array_elements(COALESCE(p_backup -> 'completions', '[]'::jsonb)) AS c
      WHERE jsonb_typeof(c) = 'object'
        AND COALESCE(c ->> 'userId', c ->> 'user_id') = v_matched_legacy_id
    LOOP
      v_date_str := COALESCE(v_item ->> 'dateKey', v_item ->> 'date_key', '');
      v_date_key := internal_security.safe_date(v_date_str);
      IF v_date_key IS NULL THEN
        RAISE EXCEPTION 'تاريخ غير صالح في سجل إتمامات النسخة الاحتياطية';
      END IF;

      IF v_date_key < DATE '2024-01-01' OR v_date_key > (v_local_today + 1) THEN
        CONTINUE;
      END IF;

      SELECT * INTO v_task
      FROM public.tasks
      WHERE id = COALESCE(v_item ->> 'taskId', v_item ->> 'task_id', '')
        AND active = true;

      IF FOUND AND (
        v_task.scope = 'unified'
        OR (v_task.scope = 'team' AND v_user.team_id IS NOT NULL AND v_task.target_team_id = v_user.team_id)
        OR (v_task.scope = 'member' AND v_task.target_user_id = v_uid)
      ) AND (
        v_task.is_recurring_daily
        OR (v_task.scheduled_date IS NOT NULL AND v_date_key = v_task.scheduled_date)
      ) THEN
        INSERT INTO public.task_completions (id, task_id, user_id, date_key, points_earned, note, completed_at)
        VALUES (
          'pimp_' || substr(md5(v_task.id || v_uid::text || v_date_key::text), 1, 16),
          v_task.id,
          v_uid,
          v_date_key,
          v_task.points,
          left(btrim(COALESCE(v_item ->> 'note', '')), 500),
          internal_security.safe_timestamptz(COALESCE(v_item ->> 'completedAt', v_item ->> 'completed_at'), now())
        )
        ON CONFLICT DO NOTHING;
        IF FOUND THEN v_comp_count := v_comp_count + 1; END IF;
      END IF;
    END LOOP;

    -- 2) استيراد الإنجازات الإضافية غير المرتبطة بمهام مع حدود يومية وإجمالية صارمة
    FOR v_item IN
      SELECT a FROM jsonb_array_elements(COALESCE(p_backup -> 'achievements', '[]'::jsonb)) AS a
      WHERE jsonb_typeof(a) = 'object'
        AND COALESCE(a ->> 'userId', a ->> 'user_id') = v_matched_legacy_id
    LOOP
      -- تجاهل إنجازات المهام لتفادي تضاعف النقاط مع task_completions
      IF COALESCE(v_item ->> 'source', '') = 'task' THEN
        CONTINUE;
      END IF;

      IF v_total_migrated_count >= 100 THEN
        EXIT;
      END IF;

      v_date_str := COALESCE(v_item ->> 'dateKey', v_item ->> 'date_key', '');
      v_date_key := internal_security.safe_date(v_date_str);
      IF v_date_key IS NULL THEN
        RAISE EXCEPTION 'تاريخ غير صالح في سجل إنجازات النسخة الاحتياطية';
      END IF;

      IF v_date_key < DATE '2024-01-01' OR v_date_key > (v_local_today + 1) THEN
        CONTINUE;
      END IF;

      v_title := left(btrim(COALESCE(v_item ->> 'title', '')), 160);
      IF length(v_title) < 2 THEN
        CONTINUE;
      END IF;

      v_cat := CASE
        WHEN (v_item ->> 'category') IN ('sales','followup','training','leadership','milestone') THEN v_item ->> 'category'
        ELSE 'milestone'
      END;

      -- فرض حد أقصى 5 إنجازات مرحلة في اليوم الواحد
      SELECT count(*) INTO v_day_ach_count
      FROM public.achievements
      WHERE user_id = v_uid AND date_key = v_date_key AND source = 'migrated_legacy';
      IF v_day_ach_count >= 5 THEN
        CONTINUE;
      END IF;

      -- احتساب النقاط من الكتالوج إذا طابق نوعاً معتمداً، وإلا تقييده بسقف 40 نقطة
      v_points := NULL;
      IF NULLIF(btrim(COALESCE(v_item ->> 'achievementTypeId', v_item ->> 'achievement_type_id', '')), '') IS NOT NULL THEN
        SELECT * INTO v_atype
        FROM public.achievement_types
        WHERE id = COALESCE(v_item ->> 'achievementTypeId', v_item ->> 'achievement_type_id')
          AND active = true;
        IF FOUND THEN
          v_points := v_atype.points;
        END IF;
      END IF;

      IF v_points IS NULL THEN
        v_points := GREATEST(5, LEAST(40, internal_security.safe_int(v_item ->> 'points', 10)));
      END IF;

      -- بصمة منع التكرار لا تعتمد على حقل الملاحظة حتى لا يُتحايل عليها بتعديل حرف
      v_fp := encode(digest(lower(v_title) || '|' || v_date_key::text || '|' || v_cat, 'sha256'), 'hex');

      INSERT INTO public.achievements (
        id, user_id, title, category, points, note, date_key, source, legacy_fingerprint, created_at
      ) VALUES (
        'pach_' || substr(v_fp, 1, 12) || '_' || substr(v_uid::text, 1, 6),
        v_uid,
        v_title,
        v_cat,
        v_points,
        left(btrim(COALESCE(v_item ->> 'note', '')), 500),
        v_date_key,
        'migrated_legacy',
        v_fp,
        internal_security.safe_timestamptz(COALESCE(v_item ->> 'createdAt', v_item ->> 'created_at'), now())
      )
      ON CONFLICT DO NOTHING;

      IF FOUND THEN
        v_ach_count := v_ach_count + 1;
        v_total_migrated_count := v_total_migrated_count + 1;
      END IF;
    END LOOP;

    IF v_comp_count > 0 OR v_ach_count > 0 THEN
      PERFORM public.write_audit_log(
        'import_personal_backup',
        'achievements',
        v_uid::text,
        format('استيراد شخصي للعضو %s: %s إتمامات، %s إنجازات', v_user.name, v_comp_count, v_ach_count),
        NULL,
        jsonb_build_object('completions', v_comp_count, 'achievements', v_ach_count)
      );
    END IF;
  EXCEPTION WHEN OTHERS THEN
    PERFORM internal_security.clear_context_token('audit_internal');
    PERFORM internal_security.clear_context_token('migration_mode');
    RAISE;
  END;

  PERFORM internal_security.clear_context_token('audit_internal');
  PERFORM internal_security.clear_context_token('migration_mode');

  RETURN jsonb_build_object('imported_completions', v_comp_count, 'imported_achievements', v_ach_count);
END;
$$;

REVOKE ALL ON FUNCTION public.import_my_personal_backup(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.import_my_personal_backup(JSONB) TO authenticated;

-- ============================================================================
-- 9. استعادة النسخة الاحتياطية الكاملة (للمدير المعتمد فقط داخل معاملة ذرية واحدة)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.restore_full_backup(p_backup JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_team JSONB;
  v_atype JSONB;
  v_task JSONB;
  v_user JSONB;
  v_notif JSONB;
  v_comp JSONB;
  v_ach JSONB;
  v_target_uid UUID;
  v_legacy_id TEXT;
  v_email TEXT;
  v_team_id TEXT;
  v_team_name TEXT;
  v_candidate_team_id TEXT;
  v_task_id TEXT;
  v_task_title TEXT;
  v_task_scope TEXT;
  v_task_cat TEXT;
  v_task_team_id TEXT;
  v_task_user_id UUID;
  v_task_row public.tasks%ROWTYPE;
  v_target_profile public.profiles%ROWTYPE;
  v_settings_obj JSONB;
  v_date_str TEXT;
  v_date_key DATE;
  v_local_today DATE;
  v_notif_id TEXT;
  v_notif_title TEXT;
  v_notif_msg TEXT;
  v_notif_type TEXT;
  v_notif_scope TEXT;
  v_notif_team_id TEXT;
  v_notif_user_id UUID;
  v_teams_count INT := 0;
  v_tasks_count INT := 0;
  v_snapshots_count INT := 0;
  v_comp_count INT := 0;
  v_ach_count INT := 0;
  v_fp TEXT;
  v_user_map JSONB := '{}'::jsonb;
  v_users_arr JSONB;
  v_comps_arr JSONB;
  v_achs_arr JSONB;
  v_pts INT;
  v_atype_id TEXT;
  v_ts TIMESTAMPTZ;
BEGIN
  IF v_uid IS NULL
     OR public.current_user_role() <> 'admin'
     OR NOT public.is_approved_active_user()
     OR NOT EXISTS (
       SELECT 1 FROM public.profiles
       WHERE id = v_uid AND role = 'admin' AND active = true AND approval_status = 'approved'
     ) THEN
    RAISE EXCEPTION 'الاستعادة الكاملة متاحة لمدير النظام المعتمد فقط';
  END IF;

  v_local_today := public.app_local_today(NULL);

  IF p_backup IS NULL OR jsonb_typeof(p_backup) <> 'object' THEN
    RAISE EXCEPTION 'بنية ملف الاستعادة غير صالحة';
  END IF;

  v_users_arr := COALESCE(p_backup -> 'users', p_backup -> 'profiles_metadata', '[]'::jsonb);
  v_comps_arr := COALESCE(p_backup -> 'completions', p_backup -> 'task_completions', '[]'::jsonb);
  v_achs_arr := COALESCE(p_backup -> 'achievements', '[]'::jsonb);

  IF jsonb_typeof(COALESCE(p_backup -> 'teams', '[]'::jsonb)) <> 'array'
     OR jsonb_typeof(COALESCE(p_backup -> 'achievement_types', '[]'::jsonb)) <> 'array'
     OR jsonb_typeof(v_users_arr) <> 'array'
     OR jsonb_typeof(COALESCE(p_backup -> 'tasks', '[]'::jsonb)) <> 'array'
     OR jsonb_typeof(v_comps_arr) <> 'array'
     OR jsonb_typeof(v_achs_arr) <> 'array'
     OR jsonb_typeof(COALESCE(p_backup -> 'notifications', '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'تنسيق مصفوفات النسخة الاحتياطية غير صالح';
  END IF;

  IF jsonb_array_length(COALESCE(p_backup -> 'teams', '[]'::jsonb)) > 500
     OR jsonb_array_length(COALESCE(p_backup -> 'achievement_types', '[]'::jsonb)) > 500
     OR jsonb_array_length(v_users_arr) > 5000
     OR jsonb_array_length(COALESCE(p_backup -> 'tasks', '[]'::jsonb)) > 5000
     OR jsonb_array_length(v_comps_arr) > 25000
     OR jsonb_array_length(v_achs_arr) > 25000
     OR jsonb_array_length(COALESCE(p_backup -> 'notifications', '[]'::jsonb)) > 5000 THEN
    RAISE EXCEPTION 'حجم ملف الاستعادة يتجاوز الحد الأقصى المسموح للمعاملة الواحدة';
  END IF;

  PERFORM internal_security.issue_context_token('migration_mode');
  PERFORM internal_security.issue_context_token('audit_internal');

  BEGIN
    -- 0) الإعدادات العامة والهوية (اختيارية عند تضمينها في النسخة الاحتياطية)
    v_settings_obj := p_backup -> 'settings';
    IF v_settings_obj IS NOT NULL AND jsonb_typeof(v_settings_obj) = 'object' THEN
      UPDATE public.app_settings
      SET
        app_name = COALESCE(NULLIF(btrim(COALESCE(v_settings_obj ->> 'appName', v_settings_obj ->> 'app_name', '')), ''), app_name),
        team_name = COALESCE(NULLIF(btrim(COALESCE(v_settings_obj ->> 'teamName', v_settings_obj ->> 'team_name', '')), ''), team_name),
        team_leader_name = COALESCE(NULLIF(btrim(COALESCE(v_settings_obj ->> 'teamLeaderName', v_settings_obj ->> 'team_leader_name', '')), ''), team_leader_name),
        country_name = COALESCE(NULLIF(btrim(COALESCE(v_settings_obj ->> 'countryName', v_settings_obj ->> 'country_name', '')), ''), country_name),
        country_code = COALESCE(NULLIF(btrim(COALESCE(v_settings_obj ->> 'countryCode', v_settings_obj ->> 'country_code', '')), ''), country_code),
        currency_name = COALESCE(NULLIF(btrim(COALESCE(v_settings_obj ->> 'currencyName', v_settings_obj ->> 'currency_name', '')), ''), currency_name),
        currency_code = COALESCE(NULLIF(btrim(COALESCE(v_settings_obj ->> 'currencyCode', v_settings_obj ->> 'currency_code', '')), ''), currency_code),
        timezone = COALESCE(NULLIF(btrim(COALESCE(v_settings_obj ->> 'timezone', '')), ''), timezone),
        language_code = COALESCE(NULLIF(btrim(COALESCE(v_settings_obj ->> 'languageCode', v_settings_obj ->> 'language_code', '')), ''), language_code),
        direction = COALESCE(NULLIF(btrim(COALESCE(v_settings_obj ->> 'direction', '')), ''), direction),
        date_locale = COALESCE(NULLIF(btrim(COALESCE(v_settings_obj ->> 'dateLocale', v_settings_obj ->> 'date_locale', '')), ''), date_locale)
      WHERE id = 'default';
    END IF;

  -- 1) المجموعات
  FOR v_team IN SELECT * FROM jsonb_array_elements(COALESCE(p_backup -> 'teams', '[]'::jsonb))
  LOOP
    IF jsonb_typeof(v_team) <> 'object' THEN CONTINUE; END IF;
    v_team_id := NULLIF(left(btrim(COALESCE(v_team ->> 'id', '')), 120), '');
    v_team_name := NULLIF(left(btrim(COALESCE(v_team ->> 'name', '')), 160), '');
    IF v_team_id IS NULL OR v_team_name IS NULL THEN
      RAISE EXCEPTION 'توجد مجموعة بمعرّف أو اسم فارغ في النسخة الاحتياطية';
    END IF;

    INSERT INTO public.teams (id, name, description, created_at)
    VALUES (
      v_team_id,
      v_team_name,
      left(btrim(COALESCE(v_team ->> 'description', '')), 500),
      internal_security.safe_timestamptz(COALESCE(v_team ->> 'createdAt', v_team ->> 'created_at'), now())
    )
    ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description;
    v_teams_count := v_teams_count + 1;
  END LOOP;

  -- 2) أنواع الإنجازات الميدانية
  FOR v_atype IN SELECT * FROM jsonb_array_elements(COALESCE(p_backup -> 'achievement_types', '[]'::jsonb))
  LOOP
    IF jsonb_typeof(v_atype) <> 'object' THEN CONTINUE; END IF;
    IF NULLIF(btrim(COALESCE(v_atype ->> 'id', '')), '') IS NULL
       OR NULLIF(btrim(COALESCE(v_atype ->> 'title', '')), '') IS NULL THEN
      CONTINUE;
    END IF;

    INSERT INTO public.achievement_types (id, title, description, points, active)
    VALUES (
      left(btrim(v_atype ->> 'id'), 120),
      left(btrim(v_atype ->> 'title'), 160),
      left(btrim(COALESCE(v_atype ->> 'description', '')), 500),
      GREATEST(1, LEAST(100, internal_security.safe_int(v_atype ->> 'points', 15))),
      internal_security.safe_bool(v_atype ->> 'active', true)
    )
    ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, points = EXCLUDED.points, active = EXCLUDED.active;
  END LOOP;

  -- 3) مطابقة المستخدمين الموجودين أو ترحيل بيانات غير المسجلين (دون منح أي صلاحية admin تلقائياً)
  FOR v_user IN SELECT * FROM jsonb_array_elements(v_users_arr)
  LOOP
    IF jsonb_typeof(v_user) <> 'object' THEN CONTINUE; END IF;
    v_legacy_id := NULLIF(btrim(COALESCE(v_user ->> 'id', '')), '');
    v_email := NULLIF(lower(btrim(COALESCE(v_user ->> 'email', ''))), '');

    IF v_legacy_id IS NULL OR v_email IS NULL OR position('@' IN v_email) <= 1 THEN
      RAISE EXCEPTION 'يوجد سجل مستخدم ببريد إلكتروني أو معرّف غير صالح في النسخة الاحتياطية';
    END IF;

    v_candidate_team_id := NULLIF(btrim(COALESCE(v_user ->> 'teamId', v_user ->> 'team_id', '')), '');
    IF v_candidate_team_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.teams WHERE id = v_candidate_team_id) THEN
      v_candidate_team_id := NULL;
    END IF;

    SELECT id INTO v_target_uid FROM public.profiles WHERE lower(email) = v_email LIMIT 1;

    IF v_target_uid IS NOT NULL THEN
      v_user_map := jsonb_set(v_user_map, ARRAY[v_legacy_id], to_jsonb(v_target_uid::text));
      -- تحديث المجموعة والترشيح فقط لغير المدير دون تعديل role أو active أو approval_status تلقائياً
      UPDATE public.profiles
      SET
        team_id = CASE WHEN role = 'admin' THEN NULL ELSE COALESCE(v_candidate_team_id, team_id) END,
        leadership_nominated = CASE
          WHEN role = 'member' THEN COALESCE(
            internal_security.safe_bool(COALESCE(v_user ->> 'leadershipNominated', v_user ->> 'leadership_nominated'), NULL),
            leadership_nominated
          )
          ELSE false
        END
      WHERE id = v_target_uid;
    ELSE
      INSERT INTO public.legacy_import_snapshots (
        legacy_email, legacy_name, intended_role, intended_team_id,
        personal_goals, leadership_nominated, completions_payload, achievements_payload, imported_by
      ) VALUES (
        v_email,
        left(btrim(COALESCE(v_user ->> 'name', '')), 120),
        CASE WHEN (v_user ->> 'role') = 'leader' THEN 'leader' ELSE 'member' END,
        v_candidate_team_id,
        COALESCE(v_user -> 'personalGoals', v_user -> 'personal_goals', '{}'::jsonb),
        internal_security.safe_bool(COALESCE(v_user ->> 'leadershipNominated', v_user ->> 'leadership_nominated'), false),
        COALESCE((
          SELECT jsonb_agg(c) FROM jsonb_array_elements(v_comps_arr) c
          WHERE jsonb_typeof(c) = 'object' AND COALESCE(c ->> 'userId', c ->> 'user_id') = v_legacy_id
        ), '[]'::jsonb),
        COALESCE((
          SELECT jsonb_agg(a) FROM jsonb_array_elements(v_achs_arr) a
          WHERE jsonb_typeof(a) = 'object' AND COALESCE(a ->> 'userId', a ->> 'user_id') = v_legacy_id
        ), '[]'::jsonb),
        v_uid
      )
      ON CONFLICT (legacy_email) DO UPDATE SET
        legacy_name = COALESCE(NULLIF(EXCLUDED.legacy_name, ''), public.legacy_import_snapshots.legacy_name),
        intended_role = EXCLUDED.intended_role,
        intended_team_id = COALESCE(EXCLUDED.intended_team_id, public.legacy_import_snapshots.intended_team_id),
        personal_goals = CASE
          WHEN EXCLUDED.personal_goals <> '{}'::jsonb THEN EXCLUDED.personal_goals
          ELSE public.legacy_import_snapshots.personal_goals
        END,
        leadership_nominated = EXCLUDED.leadership_nominated,
        completions_payload = EXCLUDED.completions_payload,
        achievements_payload = EXCLUDED.achievements_payload,
        imported_by = EXCLUDED.imported_by;
      v_snapshots_count := v_snapshots_count + 1;
    END IF;
  END LOOP;

  -- 4) المهام مع الالتزام التام بقيد tasks_scope_target_check وسلامة المفاتيح الخارجية
  FOR v_task IN SELECT * FROM jsonb_array_elements(COALESCE(p_backup -> 'tasks', '[]'::jsonb))
  LOOP
    IF jsonb_typeof(v_task) <> 'object' THEN CONTINUE; END IF;
    v_task_id := NULLIF(left(btrim(COALESCE(v_task ->> 'id', '')), 120), '');
    v_task_title := NULLIF(left(btrim(COALESCE(v_task ->> 'title', '')), 160), '');
    v_task_scope := COALESCE(v_task ->> 'scope', '');
    v_task_cat := COALESCE(v_task ->> 'category', '');

    IF v_task_id IS NULL OR v_task_title IS NULL
       OR v_task_scope NOT IN ('unified', 'team', 'member')
       OR v_task_cat NOT IN ('sales', 'followup', 'training', 'leadership') THEN
      CONTINUE;
    END IF;

    v_task_team_id := NULL;
    v_task_user_id := NULL;

    IF v_task_scope = 'team' THEN
      v_task_team_id := NULLIF(btrim(COALESCE(v_task ->> 'targetTeamId', v_task ->> 'target_team_id', '')), '');
      IF v_task_team_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.teams WHERE id = v_task_team_id) THEN
        CONTINUE;
      END IF;
    ELSIF v_task_scope = 'member' THEN
      v_legacy_id := NULLIF(btrim(COALESCE(v_task ->> 'targetUserId', v_task ->> 'target_user_id', '')), '');
      IF v_legacy_id IS NULL OR (v_user_map ->> v_legacy_id) IS NULL THEN
        CONTINUE;
      END IF;
      v_task_user_id := (v_user_map ->> v_legacy_id)::uuid;
      IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_task_user_id) THEN
        CONTINUE;
      END IF;
    END IF;

    v_date_str := NULLIF(btrim(COALESCE(v_task ->> 'scheduledDate', v_task ->> 'scheduled_date', '')), '');
    v_date_key := internal_security.safe_date(v_date_str);

    INSERT INTO public.tasks (
      id, title, description, scope, target_team_id, target_user_id,
      category, points, scheduled_date, is_recurring_daily, active, created_by
    ) VALUES (
      v_task_id,
      v_task_title,
      left(btrim(COALESCE(v_task ->> 'description', '')), 500),
      v_task_scope,
      v_task_team_id,
      v_task_user_id,
      v_task_cat,
      GREATEST(1, LEAST(200, internal_security.safe_int(v_task ->> 'points', 15))),
      v_date_key,
      internal_security.safe_bool(COALESCE(v_task ->> 'isRecurringDaily', v_task ->> 'is_recurring_daily'), false),
      internal_security.safe_bool(v_task ->> 'active', true),
      v_uid
    )
    ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, description = EXCLUDED.description, active = EXCLUDED.active;
    v_tasks_count := v_tasks_count + 1;
  END LOOP;

    -- 5) الإتمامات للحسابات الموجودة فعلياً مع التحقق من أهلية المهمة للنطاق
    FOR v_comp IN SELECT * FROM jsonb_array_elements(v_comps_arr)
    LOOP
      IF jsonb_typeof(v_comp) <> 'object' THEN CONTINUE; END IF;
      v_legacy_id := NULLIF(btrim(COALESCE(v_comp ->> 'userId', v_comp ->> 'user_id', '')), '');
      IF v_legacy_id IS NULL OR (v_user_map ->> v_legacy_id) IS NULL THEN CONTINUE; END IF;

      v_target_uid := (v_user_map ->> v_legacy_id)::uuid;
      v_date_str := btrim(COALESCE(v_comp ->> 'dateKey', v_comp ->> 'date_key', ''));
      v_date_key := internal_security.safe_date(v_date_str);
      IF v_date_key IS NULL OR v_date_key < DATE '2024-01-01' OR v_date_key > (v_local_today + 1) THEN
        CONTINUE;
      END IF;

      v_task_id := NULLIF(left(btrim(COALESCE(v_comp ->> 'taskId', v_comp ->> 'task_id', '')), 120), '');
      IF v_task_id IS NULL THEN CONTINUE; END IF;

      SELECT * INTO v_task_row FROM public.tasks WHERE id = v_task_id;
      IF NOT FOUND THEN CONTINUE; END IF;

      SELECT * INTO v_target_profile FROM public.profiles WHERE id = v_target_uid;
      IF NOT FOUND THEN CONTINUE; END IF;

      IF NOT (
        v_task_row.scope = 'unified'
        OR (v_task_row.scope = 'team' AND v_target_profile.team_id IS NOT NULL AND v_task_row.target_team_id = v_target_profile.team_id)
        OR (v_task_row.scope = 'member' AND v_task_row.target_user_id = v_target_uid)
      ) THEN
        CONTINUE;
      END IF;

      v_pts := LEAST(
        v_task_row.points,
        GREATEST(0, internal_security.safe_int(COALESCE(v_comp ->> 'pointsEarned', v_comp ->> 'points_earned'), v_task_row.points))
      );
      v_ts := internal_security.safe_timestamptz(COALESCE(v_comp ->> 'completedAt', v_comp ->> 'completed_at'), now());

      INSERT INTO public.task_completions (id, task_id, user_id, date_key, points_earned, note, completed_at)
      VALUES (
        'rstc_' || substr(md5(v_task_id || '|' || v_target_uid::text || '|' || v_date_key::text), 1, 16),
        v_task_id,
        v_target_uid,
        v_date_key,
        v_pts,
        left(btrim(COALESCE(v_comp ->> 'note', '')), 500),
        v_ts
      )
      ON CONFLICT DO NOTHING;
      IF FOUND THEN v_comp_count := v_comp_count + 1; END IF;
    END LOOP;

    -- 6) الإنجازات للحسابات الموجودة فعلياً (تجاهل source='task' لمنع تضاعف النقاط)
    FOR v_ach IN SELECT * FROM jsonb_array_elements(v_achs_arr)
    LOOP
      IF jsonb_typeof(v_ach) <> 'object' THEN CONTINUE; END IF;
      IF COALESCE(v_ach ->> 'source', '') = 'task' THEN CONTINUE; END IF;

      v_legacy_id := NULLIF(btrim(COALESCE(v_ach ->> 'userId', v_ach ->> 'user_id', '')), '');
      IF v_legacy_id IS NULL OR (v_user_map ->> v_legacy_id) IS NULL THEN CONTINUE; END IF;

      v_target_uid := (v_user_map ->> v_legacy_id)::uuid;
      v_date_str := btrim(COALESCE(v_ach ->> 'dateKey', v_ach ->> 'date_key', ''));
      v_date_key := internal_security.safe_date(v_date_str);
      IF v_date_key IS NULL OR v_date_key < DATE '2024-01-01' OR v_date_key > (v_local_today + 1) THEN
        CONTINUE;
      END IF;

      v_task_title := left(btrim(COALESCE(v_ach ->> 'title', 'إنجاز مستعاد')), 160);
      IF v_task_title = '' THEN v_task_title := 'إنجاز مستعاد'; END IF;
      v_task_cat := CASE
        WHEN (v_ach ->> 'category') IN ('sales','followup','training','leadership','milestone') THEN v_ach ->> 'category'
        ELSE 'milestone'
      END;

      v_fp := encode(digest(lower(v_task_title) || '|' || v_date_key::text || '|' || v_task_cat, 'sha256'), 'hex');
      v_pts := GREATEST(0, LEAST(200, internal_security.safe_int(v_ach ->> 'points', 10)));
      v_atype_id := NULLIF(left(btrim(COALESCE(v_ach ->> 'achievementTypeId', v_ach ->> 'achievement_type_id', '')), 120), '');
      IF v_atype_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.achievement_types WHERE id = v_atype_id) THEN
        v_atype_id := NULL;
      END IF;
      v_ts := internal_security.safe_timestamptz(COALESCE(v_ach ->> 'createdAt', v_ach ->> 'created_at'), now());

      INSERT INTO public.achievements (
        id, user_id, achievement_type_id, title, category, points, note, date_key, source, legacy_fingerprint, created_at
      ) VALUES (
        'rach_' || substr(v_fp, 1, 12) || '_' || substr(v_target_uid::text, 1, 8),
        v_target_uid,
        v_atype_id,
        v_task_title,
        v_task_cat,
        v_pts,
        left(btrim(COALESCE(v_ach ->> 'note', '')), 500),
        v_date_key,
        'migrated_legacy',
        v_fp,
        v_ts
      )
      ON CONFLICT DO NOTHING;
      IF FOUND THEN v_ach_count := v_ach_count + 1; END IF;
    END LOOP;

    -- 7) الإشعارات مع الحفاظ على خصوصية نطاق المستهدفين (all / team / user)
    FOR v_notif IN SELECT * FROM jsonb_array_elements(COALESCE(p_backup -> 'notifications', '[]'::jsonb))
    LOOP
      IF jsonb_typeof(v_notif) <> 'object' THEN CONTINUE; END IF;
      v_notif_id := NULLIF(left(btrim(COALESCE(v_notif ->> 'id', '')), 120), '');
      v_notif_title := NULLIF(left(btrim(COALESCE(v_notif ->> 'title', '')), 160), '');
      v_notif_msg := NULLIF(left(btrim(COALESCE(v_notif ->> 'message', '')), 2000), '');
      IF v_notif_id IS NULL OR v_notif_title IS NULL OR v_notif_msg IS NULL THEN
        CONTINUE;
      END IF;

      v_notif_type := COALESCE(v_notif ->> 'type', 'directive');
      IF v_notif_type NOT IN ('directive', 'task', 'badge', 'encouragement') THEN
        v_notif_type := 'directive';
      END IF;

      v_notif_scope := COALESCE(v_notif ->> 'targetScope', v_notif ->> 'target_scope', 'all');
      IF v_notif_scope NOT IN ('all', 'team', 'user') THEN
        CONTINUE;
      END IF;

      v_notif_team_id := NULL;
      v_notif_user_id := NULL;

      IF v_notif_scope = 'team' THEN
        v_notif_team_id := NULLIF(btrim(COALESCE(v_notif ->> 'targetTeamId', v_notif ->> 'target_team_id', '')), '');
        IF v_notif_team_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.teams WHERE id = v_notif_team_id) THEN
          CONTINUE;
        END IF;
      ELSIF v_notif_scope = 'user' THEN
        v_legacy_id := NULLIF(btrim(COALESCE(v_notif ->> 'targetUserId', v_notif ->> 'target_user_id', '')), '');
        IF v_legacy_id IS NULL OR (v_user_map ->> v_legacy_id) IS NULL THEN
          CONTINUE;
        END IF;
        v_notif_user_id := (v_user_map ->> v_legacy_id)::uuid;
        IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_notif_user_id) THEN
          CONTINUE;
        END IF;
      END IF;

      v_ts := internal_security.safe_timestamptz(COALESCE(v_notif ->> 'createdAt', v_notif ->> 'created_at'), now());

      INSERT INTO public.notifications (
        id, title, message, type, target_scope, target_team_id, target_user_id, sender_id, sender_name, created_at
      ) VALUES (
        v_notif_id,
        v_notif_title,
        v_notif_msg,
        v_notif_type,
        v_notif_scope,
        v_notif_team_id,
        v_notif_user_id,
        v_uid,
        left(btrim(COALESCE(NULLIF(btrim(COALESCE(v_notif ->> 'senderName', v_notif ->> 'sender_name', '')), ''), 'الإدارة')), 120),
        v_ts
      )
      ON CONFLICT (id) DO NOTHING;
    END LOOP;

    -- 8) ربط قائد المجموعة بأمان عند مطابقته لحساب قائد معتمد نشط في نفس المجموعة
    FOR v_team IN SELECT * FROM jsonb_array_elements(COALESCE(p_backup -> 'teams', '[]'::jsonb))
    LOOP
      IF jsonb_typeof(v_team) <> 'object' THEN CONTINUE; END IF;
      v_team_id := NULLIF(left(btrim(COALESCE(v_team ->> 'id', '')), 120), '');
      v_legacy_id := NULLIF(btrim(COALESCE(v_team ->> 'leaderId', v_team ->> 'leader_id', '')), '');
      IF v_team_id IS NULL OR v_legacy_id IS NULL OR (v_user_map ->> v_legacy_id) IS NULL THEN
        CONTINUE;
      END IF;

      v_target_uid := (v_user_map ->> v_legacy_id)::uuid;
      UPDATE public.teams t
      SET leader_id = v_target_uid
      WHERE t.id = v_team_id
        AND EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = v_target_uid
            AND p.active = true
            AND p.approval_status = 'approved'
            AND p.role = 'leader'
            AND p.team_id = v_team_id
        );
    END LOOP;

    PERFORM public.write_audit_log(
      'restore_full_backup',
      'system',
      'backup_restore',
      format('استعادة نسخة احتياطية: %s مجموعات، %s مهام، %s إتمامات، %s إنجازات، %s ملفات مؤجلة', v_teams_count, v_tasks_count, v_comp_count, v_ach_count, v_snapshots_count),
      NULL,
      jsonb_build_object('teams', v_teams_count, 'tasks', v_tasks_count, 'completions', v_comp_count, 'achievements', v_ach_count, 'staged_snapshots', v_snapshots_count)
    );
  EXCEPTION WHEN OTHERS THEN
    PERFORM internal_security.clear_context_token('audit_internal');
    PERFORM internal_security.clear_context_token('migration_mode');
    RAISE;
  END;

  PERFORM internal_security.clear_context_token('audit_internal');
  PERFORM internal_security.clear_context_token('migration_mode');

  RETURN jsonb_build_object(
    'teams', v_teams_count,
    'tasks', v_tasks_count,
    'completions', v_comp_count,
    'achievements', v_ach_count,
    'staged_snapshots', v_snapshots_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.restore_full_backup(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restore_full_backup(JSONB) TO authenticated;
