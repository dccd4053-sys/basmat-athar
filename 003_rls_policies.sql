-- ============================================================================
-- بصمة أثر | رفيق الإنجاز اليومي
-- 003_rls_policies.sql: سياسات الخصوصية الإلزامية على مستوى قاعدة البيانات (RLS)
-- مراجع ومُحصَّن بمبدأ أقل صلاحية (Least Privilege) للتوافق مع PostgreSQL 17 و Supabase
-- ============================================================================

-- تفعيل RLS على جميع الجداول الأحد عشر
ALTER TABLE public.teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.achievement_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_completions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.achievements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.legacy_import_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

-- إسقاط أي سياسات قديمة غير مقصودة على الجداول الأحد عشر قبل إعادة بناء السياسات المعتمدة
DO $$
DECLARE
  v_pol RECORD;
BEGIN
  FOR v_pol IN
    SELECT schemaname, tablename, policyname
    FROM pg_catalog.pg_policies
    WHERE schemaname = 'public'
      AND tablename IN (
        'teams',
        'profiles',
        'achievement_types',
        'tasks',
        'task_completions',
        'achievements',
        'notifications',
        'notification_reads',
        'legacy_import_snapshots',
        'admin_audit_logs',
        'app_settings'
      )
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', v_pol.policyname, v_pol.schemaname, v_pol.tablename);
  END LOOP;
END
$$;

-- سحب كافة الصلاحيات الافتراضية على مستوى الجداول من PUBLIC و anon و authenticated
REVOKE ALL ON TABLE public.teams FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.profiles FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.achievement_types FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.tasks FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.task_completions FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.achievements FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.notifications FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.notification_reads FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.legacy_import_snapshots FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.admin_audit_logs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.app_settings FROM PUBLIC, anon, authenticated;

-- منح أقل صلاحيات جدولية مطلوبة لـ authenticated فقط (ولا شيء مباشرة لـ anon)
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.teams TO authenticated;
GRANT SELECT, UPDATE ON TABLE public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.achievement_types TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tasks TO authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.task_completions TO authenticated;
GRANT SELECT, INSERT ON TABLE public.achievements TO authenticated;
GRANT SELECT, INSERT ON TABLE public.notifications TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.notification_reads TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.legacy_import_snapshots TO authenticated;
GRANT SELECT ON TABLE public.admin_audit_logs TO authenticated;
GRANT SELECT, UPDATE ON TABLE public.app_settings TO authenticated;

-- ----------------------------------------------------------------------------
-- 0. بديل آمن لـ public_team_options وإعدادات الهوية العامة وقائمة أعضاء القائد المختصرة
-- ----------------------------------------------------------------------------
-- دالة مقيدة ترجع (id, name) فقط لشاشة التسجيل دون كشف leader_id أو الوصف أو إتاحة جدول teams لـ anon
CREATE OR REPLACE FUNCTION public.get_public_team_options()
RETURNS TABLE (id TEXT, name TEXT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT t.id, t.name
  FROM public.teams t
  ORDER BY t.name;
$$;

REVOKE ALL ON FUNCTION public.get_public_team_options() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_team_options() TO anon, authenticated;

-- استخدام security_invoker = true و security_barrier = true على العرض مع استدعاء الدالة المقيدة أعلاه
CREATE OR REPLACE VIEW public.public_team_options
WITH (security_invoker = true, security_barrier = true) AS
SELECT id, name FROM public.get_public_team_options();

REVOKE ALL ON public.public_team_options FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.public_team_options TO anon, authenticated;

-- دالة قراءة آمنة لإعدادات الهوية والمنطقة الزمنية الافتراضية لشاشة الدخول والتطبيق (دون أي PII)
CREATE OR REPLACE FUNCTION public.get_app_settings()
RETURNS TABLE (
  app_name TEXT,
  team_name TEXT,
  team_leader_name TEXT,
  country_name TEXT,
  country_code TEXT,
  currency_name TEXT,
  currency_code TEXT,
  timezone TEXT,
  language_code TEXT,
  direction TEXT,
  date_locale TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT
    s.app_name,
    s.team_name,
    s.team_leader_name,
    s.country_name,
    s.country_code,
    s.currency_name,
    s.currency_code,
    s.timezone,
    s.language_code,
    s.direction,
    s.date_locale
  FROM public.app_settings s
  WHERE s.id = 'default';
$$;

REVOKE ALL ON FUNCTION public.get_app_settings() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_app_settings() TO anon, authenticated;

-- دالة وعرض مقيدان لقائد المجموعة: يرجعان البيانات التشغيلية لأعضاء مجموعته النشطين المعتمدين فقط
-- دون كشف email أو phone أو requested_team_id
CREATE OR REPLACE FUNCTION public.get_my_team_profiles()
RETURNS TABLE (
  id UUID,
  name TEXT,
  role TEXT,
  team_id TEXT,
  approval_status TEXT,
  active BOOLEAN,
  leadership_nominated BOOLEAN,
  daily_outreach INTEGER,
  daily_follow_ups INTEGER,
  weekly_presentations INTEGER,
  monthly_new_members INTEGER,
  joined_at DATE,
  created_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT
    p.id,
    p.name,
    p.role,
    p.team_id,
    p.approval_status,
    p.active,
    p.leadership_nominated,
    p.daily_outreach,
    p.daily_follow_ups,
    p.weekly_presentations,
    p.monthly_new_members,
    p.joined_at,
    p.created_at
  FROM public.profiles p
  WHERE public.is_approved_active_user()
    AND public.current_user_role() IN ('leader', 'admin')
    AND public.current_user_team_id() IS NOT NULL
    AND p.team_id IS NOT NULL
    AND p.team_id = public.current_user_team_id()
    AND p.role IN ('leader', 'member')
    AND p.active = true
    AND p.approval_status = 'approved'
  ORDER BY p.created_at ASC;
$$;

REVOKE ALL ON FUNCTION public.get_my_team_profiles() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_team_profiles() TO authenticated;

CREATE OR REPLACE VIEW public.leader_team_profiles
WITH (security_invoker = true, security_barrier = true) AS
SELECT
  id,
  name,
  role,
  team_id,
  approval_status,
  active,
  leadership_nominated,
  daily_outreach,
  daily_follow_ups,
  weekly_presentations,
  monthly_new_members,
  joined_at,
  created_at
FROM public.get_my_team_profiles();

REVOKE ALL ON public.leader_team_profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.leader_team_profiles TO authenticated;

-- ----------------------------------------------------------------------------
-- 1. سياسات profiles (حماية email/phone: القراءة المباشرة لصاحب الحساب والمدير فقط)
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS profiles_select_policy ON public.profiles;
CREATE POLICY profiles_select_policy ON public.profiles
FOR SELECT TO authenticated
USING (
  id = auth.uid()
  OR (public.current_user_role() = 'admin' AND public.is_approved_active_user())
);

-- التحديث المباشر على جدول profiles مقصور على صاحب الحساب (البيانات الشخصية) أو المدير فقط؛
-- ترشيح قائد الفريق للأعضاء يتم حصراً عبر الدالة المقيدة public.leader_toggle_nomination()
DROP POLICY IF EXISTS profiles_update_policy ON public.profiles;
CREATE POLICY profiles_update_policy ON public.profiles
FOR UPDATE TO authenticated
USING (
  (id = auth.uid() AND public.is_approved_active_user())
  OR (public.current_user_role() = 'admin' AND public.is_approved_active_user())
)
WITH CHECK (
  (id = auth.uid() AND public.is_approved_active_user())
  OR (public.current_user_role() = 'admin' AND public.is_approved_active_user())
);

-- ----------------------------------------------------------------------------
-- 2. سياسات teams
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS teams_select_policy ON public.teams;
CREATE POLICY teams_select_policy ON public.teams
FOR SELECT TO authenticated
USING (
  public.is_approved_active_user()
  AND (
    public.current_user_role() = 'admin'
    OR (public.current_user_team_id() IS NOT NULL AND id = public.current_user_team_id())
  )
);

DROP POLICY IF EXISTS teams_admin_insert ON public.teams;
CREATE POLICY teams_admin_insert ON public.teams
FOR INSERT TO authenticated
WITH CHECK (public.current_user_role() = 'admin' AND public.is_approved_active_user());

DROP POLICY IF EXISTS teams_admin_update ON public.teams;
CREATE POLICY teams_admin_update ON public.teams
FOR UPDATE TO authenticated
USING (public.current_user_role() = 'admin' AND public.is_approved_active_user())
WITH CHECK (public.current_user_role() = 'admin' AND public.is_approved_active_user());

DROP POLICY IF EXISTS teams_admin_delete ON public.teams;
CREATE POLICY teams_admin_delete ON public.teams
FOR DELETE TO authenticated
USING (public.current_user_role() = 'admin' AND public.is_approved_active_user());

-- ----------------------------------------------------------------------------
-- 3. سياسات achievement_types (قراءة للمفعّل للمعتمدين، وإدارة مستقلة للمدير فقط)
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS achievement_types_select ON public.achievement_types;
CREATE POLICY achievement_types_select ON public.achievement_types
FOR SELECT TO authenticated
USING (
  public.is_approved_active_user()
  AND (active = true OR public.current_user_role() = 'admin')
);

DROP POLICY IF EXISTS achievement_types_admin_all ON public.achievement_types;

DROP POLICY IF EXISTS achievement_types_admin_insert ON public.achievement_types;
CREATE POLICY achievement_types_admin_insert ON public.achievement_types
FOR INSERT TO authenticated
WITH CHECK (public.current_user_role() = 'admin' AND public.is_approved_active_user());

DROP POLICY IF EXISTS achievement_types_admin_update ON public.achievement_types;
CREATE POLICY achievement_types_admin_update ON public.achievement_types
FOR UPDATE TO authenticated
USING (public.current_user_role() = 'admin' AND public.is_approved_active_user())
WITH CHECK (public.current_user_role() = 'admin' AND public.is_approved_active_user());

DROP POLICY IF EXISTS achievement_types_admin_delete ON public.achievement_types;
CREATE POLICY achievement_types_admin_delete ON public.achievement_types
FOR DELETE TO authenticated
USING (public.current_user_role() = 'admin' AND public.is_approved_active_user());

-- ----------------------------------------------------------------------------
-- 4. سياسات tasks (المدير للكل، والقائد ينشئ ويُدير مهام مجموعته فقط)
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS tasks_select_policy ON public.tasks;
CREATE POLICY tasks_select_policy ON public.tasks
FOR SELECT TO authenticated
USING (
  public.is_approved_active_user()
  AND (
    public.current_user_role() = 'admin'
    OR scope = 'unified'
    OR (
      scope = 'team'
      AND public.current_user_team_id() IS NOT NULL
      AND target_team_id = public.current_user_team_id()
    )
    OR (scope = 'member' AND target_user_id = auth.uid())
    OR (
      public.current_user_role() = 'leader'
      AND scope = 'member'
      AND public.is_user_in_my_team(target_user_id, false)
    )
  )
);

DROP POLICY IF EXISTS tasks_insert_policy ON public.tasks;
CREATE POLICY tasks_insert_policy ON public.tasks
FOR INSERT TO authenticated
WITH CHECK (
  public.is_approved_active_user()
  AND created_by = auth.uid()
  AND (
    public.current_user_role() = 'admin'
    OR (
      public.current_user_role() = 'leader'
      AND public.current_user_team_id() IS NOT NULL
      AND (
        (scope = 'team' AND target_team_id = public.current_user_team_id())
        OR (scope = 'member' AND public.is_user_in_my_team(target_user_id, true))
      )
    )
  )
);

DROP POLICY IF EXISTS tasks_admin_update ON public.tasks;
DROP POLICY IF EXISTS tasks_update_policy ON public.tasks;
CREATE POLICY tasks_update_policy ON public.tasks
FOR UPDATE TO authenticated
USING (
  public.is_approved_active_user()
  AND (
    public.current_user_role() = 'admin'
    OR (
      public.current_user_role() = 'leader'
      AND public.current_user_team_id() IS NOT NULL
      AND created_by = auth.uid()
      AND (
        (scope = 'team' AND target_team_id = public.current_user_team_id())
        OR (scope = 'member' AND public.is_user_in_my_team(target_user_id, false))
      )
    )
  )
)
WITH CHECK (
  public.is_approved_active_user()
  AND (
    public.current_user_role() = 'admin'
    OR (
      public.current_user_role() = 'leader'
      AND public.current_user_team_id() IS NOT NULL
      AND created_by = auth.uid()
      AND (
        (scope = 'team' AND target_team_id = public.current_user_team_id())
        OR (scope = 'member' AND public.is_user_in_my_team(target_user_id, true))
      )
    )
  )
);

DROP POLICY IF EXISTS tasks_admin_delete ON public.tasks;
DROP POLICY IF EXISTS tasks_delete_policy ON public.tasks;
CREATE POLICY tasks_delete_policy ON public.tasks
FOR DELETE TO authenticated
USING (
  public.is_approved_active_user()
  AND (
    public.current_user_role() = 'admin'
    OR (
      public.current_user_role() = 'leader'
      AND public.current_user_team_id() IS NOT NULL
      AND created_by = auth.uid()
      AND (
        (scope = 'team' AND target_team_id = public.current_user_team_id())
        OR (scope = 'member' AND public.is_user_in_my_team(target_user_id, false))
      )
    )
  )
);

-- ----------------------------------------------------------------------------
-- 5. سياسات task_completions (منع العضو والقائد من الحذف المباشر؛ الحذف للمدير فقط مع بقاء مزامنة الإنجازات)
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS completions_select_policy ON public.task_completions;
CREATE POLICY completions_select_policy ON public.task_completions
FOR SELECT TO authenticated
USING (
  public.is_approved_active_user()
  AND (
    user_id = auth.uid()
    OR public.current_user_role() = 'admin'
    OR (
      public.current_user_role() = 'leader'
      AND public.is_user_in_my_team(user_id, true)
    )
  )
);

DROP POLICY IF EXISTS completions_insert_policy ON public.task_completions;
CREATE POLICY completions_insert_policy ON public.task_completions
FOR INSERT TO authenticated
WITH CHECK (public.is_approved_active_user() AND user_id = auth.uid());

DROP POLICY IF EXISTS completions_delete_policy ON public.task_completions;
CREATE POLICY completions_delete_policy ON public.task_completions
FOR DELETE TO authenticated
USING (public.current_user_role() = 'admin' AND public.is_approved_active_user());

-- ----------------------------------------------------------------------------
-- 6. سياسات achievements (إدراج يدوي فقط للعضو؛ دون UPDATE أو DELETE مباشر)
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS achievements_select_policy ON public.achievements;
CREATE POLICY achievements_select_policy ON public.achievements
FOR SELECT TO authenticated
USING (
  public.is_approved_active_user()
  AND (
    user_id = auth.uid()
    OR public.current_user_role() = 'admin'
    OR (
      public.current_user_role() = 'leader'
      AND public.is_user_in_my_team(user_id, true)
    )
  )
);

DROP POLICY IF EXISTS achievements_insert_policy ON public.achievements;
CREATE POLICY achievements_insert_policy ON public.achievements
FOR INSERT TO authenticated
WITH CHECK (
  public.is_approved_active_user()
  AND user_id = auth.uid()
  AND source = 'manual'
  AND source_completion_id IS NULL
);

-- ----------------------------------------------------------------------------
-- 7. سياسات notifications و notification_reads
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS notifications_select_policy ON public.notifications;
CREATE POLICY notifications_select_policy ON public.notifications
FOR SELECT TO authenticated
USING (
  public.is_approved_active_user()
  AND (
    public.current_user_role() = 'admin'
    OR target_scope = 'all'
    OR (
      target_scope = 'team'
      AND public.current_user_team_id() IS NOT NULL
      AND target_team_id = public.current_user_team_id()
    )
    OR (target_scope = 'user' AND target_user_id = auth.uid())
    OR (
      public.current_user_role() = 'leader'
      AND target_scope = 'user'
      AND sender_id = auth.uid()
      AND public.is_user_in_my_team(target_user_id, false)
    )
  )
);

DROP POLICY IF EXISTS notifications_insert_policy ON public.notifications;
CREATE POLICY notifications_insert_policy ON public.notifications
FOR INSERT TO authenticated
WITH CHECK (
  public.is_approved_active_user()
  AND sender_id = auth.uid()
  AND (
    public.current_user_role() = 'admin'
    OR (
      public.current_user_role() = 'leader'
      AND public.current_user_team_id() IS NOT NULL
      AND (
        (target_scope = 'team' AND target_team_id = public.current_user_team_id())
        OR (target_scope = 'user' AND public.is_user_in_my_team(target_user_id, true))
      )
    )
  )
);

DROP POLICY IF EXISTS notification_reads_policy ON public.notification_reads;
CREATE POLICY notification_reads_policy ON public.notification_reads
FOR ALL TO authenticated
USING (public.is_approved_active_user() AND user_id = auth.uid())
WITH CHECK (
  public.is_approved_active_user()
  AND user_id = auth.uid()
  AND EXISTS (
    SELECT 1 FROM public.notifications n
    WHERE n.id = notification_reads.notification_id
  )
);

-- ----------------------------------------------------------------------------
-- 8. سياسات legacy_import_snapshots و admin_audit_logs
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS legacy_snapshots_admin_policy ON public.legacy_import_snapshots;
CREATE POLICY legacy_snapshots_admin_policy ON public.legacy_import_snapshots
FOR ALL TO authenticated
USING (public.current_user_role() = 'admin' AND public.is_approved_active_user())
WITH CHECK (public.current_user_role() = 'admin' AND public.is_approved_active_user());

DROP POLICY IF EXISTS audit_logs_admin_select ON public.admin_audit_logs;
CREATE POLICY audit_logs_admin_select ON public.admin_audit_logs
FOR SELECT TO authenticated
USING (public.current_user_role() = 'admin' AND public.is_approved_active_user());

-- ----------------------------------------------------------------------------
-- 9. سياسات app_settings (القراءة للمعتمدين، والتحديث للمدير المعتمد فقط)
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS app_settings_select_policy ON public.app_settings;
CREATE POLICY app_settings_select_policy ON public.app_settings
FOR SELECT TO authenticated
USING (public.is_approved_active_user());

DROP POLICY IF EXISTS app_settings_admin_update_policy ON public.app_settings;
CREATE POLICY app_settings_admin_update_policy ON public.app_settings
FOR UPDATE TO authenticated
USING (public.current_user_role() = 'admin' AND public.is_approved_active_user())
WITH CHECK (public.current_user_role() = 'admin' AND public.is_approved_active_user());
