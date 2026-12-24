-- ============================================================================
-- بصمة أثر | رفيق الإنجاز اليومي
-- 001_schema.sql: الجداول الأساسية والقيود والفهارس
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. جدول المجموعات
CREATE TABLE IF NOT EXISTS public.teams (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (btrim(name) <> ''),
  description TEXT NOT NULL DEFAULT '',
  leader_id UUID NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. جدول ملفات الأعضاء والقادة والمدراء (مرتبط بـ auth.users)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (btrim(name) <> ''),
  email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'leader', 'member')),
  team_id TEXT NULL REFERENCES public.teams(id) ON DELETE SET NULL,
  requested_team_id TEXT NULL REFERENCES public.teams(id) ON DELETE SET NULL,
  approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending', 'approved', 'suspended')),
  active BOOLEAN NOT NULL DEFAULT false,
  phone TEXT NOT NULL DEFAULT '',
  timezone TEXT NULL,
  leadership_nominated BOOLEAN NOT NULL DEFAULT false,
  daily_outreach INTEGER NOT NULL DEFAULT 4 CHECK (daily_outreach BETWEEN 1 AND 100),
  daily_follow_ups INTEGER NOT NULL DEFAULT 3 CHECK (daily_follow_ups BETWEEN 1 AND 100),
  weekly_presentations INTEGER NOT NULL DEFAULT 3 CHECK (weekly_presentations BETWEEN 1 AND 100),
  monthly_new_members INTEGER NOT NULL DEFAULT 2 CHECK (monthly_new_members BETWEEN 1 AND 100),
  joined_at DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT profiles_active_requires_approved CHECK (NOT active OR approval_status = 'approved')
);

ALTER TABLE public.teams
  DROP CONSTRAINT IF EXISTS teams_leader_id_fkey;
ALTER TABLE public.teams
  ADD CONSTRAINT teams_leader_id_fkey
  FOREIGN KEY (leader_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

-- 3. كتالوج أنواع الإنجازات الميدانية المعتمدة (يحدد نقاطها المدير في الخادم)
CREATE TABLE IF NOT EXISTS public.achievement_types (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL CHECK (btrim(title) <> ''),
  description TEXT NOT NULL DEFAULT '',
  points INTEGER NOT NULL CHECK (points BETWEEN 1 AND 100),
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 4. جدول المهام (موحدة يومية، خاصة بمجموعة، خاصة بعضو)
CREATE TABLE IF NOT EXISTS public.tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL CHECK (btrim(title) <> ''),
  description TEXT NOT NULL DEFAULT '',
  scope TEXT NOT NULL CHECK (scope IN ('unified', 'team', 'member')),
  target_team_id TEXT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  target_user_id UUID NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('sales', 'followup', 'training', 'leadership')),
  points INTEGER NOT NULL CHECK (points BETWEEN 1 AND 200),
  scheduled_date DATE NULL,
  is_recurring_daily BOOLEAN NOT NULL DEFAULT false,
  active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT tasks_scope_target_check CHECK (
    (scope = 'unified' AND target_team_id IS NULL AND target_user_id IS NULL)
    OR (scope = 'team' AND target_team_id IS NOT NULL AND target_user_id IS NULL)
    OR (scope = 'member' AND target_team_id IS NULL AND target_user_id IS NOT NULL)
  )
);

-- 5. سجل إتمام المهام اليومي
CREATE TABLE IF NOT EXISTS public.task_completions (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES public.tasks(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  date_key DATE NOT NULL,
  points_earned INTEGER NOT NULL DEFAULT 0 CHECK (points_earned >= 0),
  note TEXT NOT NULL DEFAULT '',
  completed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT task_completions_unique_per_day UNIQUE (task_id, user_id, date_key)
);

-- 6. سجل الإنجازات الشامل للعضو
CREATE TABLE IF NOT EXISTS public.achievements (
  id TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  achievement_type_id TEXT NULL REFERENCES public.achievement_types(id) ON DELETE SET NULL,
  source_completion_id TEXT NULL REFERENCES public.task_completions(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (btrim(title) <> ''),
  category TEXT NOT NULL CHECK (category IN ('sales', 'followup', 'training', 'leadership', 'milestone')),
  points INTEGER NOT NULL DEFAULT 0 CHECK (points >= 0),
  note TEXT NOT NULL DEFAULT '',
  date_key DATE NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('task', 'manual', 'badge', 'migrated_legacy')),
  legacy_fingerprint TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT achievements_unique_legacy_fp UNIQUE (user_id, legacy_fingerprint),
  CONSTRAINT achievements_unique_source_completion UNIQUE (source_completion_id),
  CONSTRAINT achievements_source_integrity_check CHECK (
    (source = 'task' AND source_completion_id IS NOT NULL)
    OR (source IN ('manual', 'badge', 'migrated_legacy') AND source_completion_id IS NULL)
  )
);

-- 7. جدول الإشعارات والتوجيهات
CREATE TABLE IF NOT EXISTS public.notifications (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL CHECK (btrim(title) <> ''),
  message TEXT NOT NULL CHECK (btrim(message) <> ''),
  type TEXT NOT NULL CHECK (type IN ('directive', 'task', 'badge', 'encouragement')),
  target_scope TEXT NOT NULL CHECK (target_scope IN ('all', 'team', 'user')),
  target_team_id TEXT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  target_user_id UUID NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  sender_id UUID NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  sender_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT notifications_scope_target_check CHECK (
    (target_scope = 'all' AND target_team_id IS NULL AND target_user_id IS NULL)
    OR (target_scope = 'team' AND target_team_id IS NOT NULL AND target_user_id IS NULL)
    OR (target_scope = 'user' AND target_team_id IS NULL AND target_user_id IS NOT NULL)
  )
);

-- 8. جدول تتبع قراءة الإشعارات لكل مستخدم
CREATE TABLE IF NOT EXISTS public.notification_reads (
  notification_id TEXT NOT NULL REFERENCES public.notifications(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  read_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (notification_id, user_id)
);

-- 9. جدول حفظ السجلات المرحلة مؤقتاً (دون أي كلمات مرور) لحين تسجيل الأعضاء وربطها
CREATE TABLE IF NOT EXISTS public.legacy_import_snapshots (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  legacy_email TEXT NOT NULL UNIQUE,
  legacy_name TEXT NOT NULL DEFAULT '',
  intended_role TEXT NOT NULL DEFAULT 'member' CHECK (intended_role IN ('leader', 'member')),
  intended_team_id TEXT NULL REFERENCES public.teams(id) ON DELETE SET NULL,
  personal_goals JSONB NOT NULL DEFAULT '{}'::jsonb,
  leadership_nominated BOOLEAN NOT NULL DEFAULT false,
  completions_payload JSONB NOT NULL DEFAULT '[]'::jsonb,
  achievements_payload JSONB NOT NULL DEFAULT '[]'::jsonb,
  imported_by UUID NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  claimed_by UUID NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  claimed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 10. سجل التدقيق الإداري (Append-Only لا يقبل التعديل أو الحذف)
CREATE TABLE IF NOT EXISTS public.admin_audit_logs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id UUID NULL,
  actor_name TEXT NOT NULL DEFAULT 'system',
  action_type TEXT NOT NULL,
  target_table TEXT NOT NULL,
  target_id TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL,
  before_data JSONB NULL,
  after_data JSONB NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 11. جدول الإعدادات العامة والهوية والمنطقة الزمنية الافتراضية (اليمن - سجل وحيد قابل للتعديل إدارياً)
CREATE TABLE IF NOT EXISTS public.app_settings (
  id TEXT PRIMARY KEY DEFAULT 'default' CHECK (id = 'default'),
  app_name TEXT NOT NULL DEFAULT 'بصمة أثر | رفيق الإنجاز اليومي' CHECK (btrim(app_name) <> ''),
  team_name TEXT NOT NULL DEFAULT 'فريق بصمة أثر' CHECK (btrim(team_name) <> ''),
  team_leader_name TEXT NOT NULL DEFAULT 'بشير العامري' CHECK (btrim(team_leader_name) <> ''),
  country_name TEXT NOT NULL DEFAULT 'اليمن' CHECK (btrim(country_name) <> ''),
  country_code TEXT NOT NULL DEFAULT 'YE' CHECK (upper(btrim(country_code)) ~ '^[A-Z]{2}$'),
  currency_name TEXT NOT NULL DEFAULT 'الريال اليمني' CHECK (btrim(currency_name) <> ''),
  currency_code TEXT NOT NULL DEFAULT 'YER' CHECK (upper(btrim(currency_code)) ~ '^[A-Z]{3,10}$'),
  timezone TEXT NOT NULL DEFAULT 'Asia/Aden' CHECK (btrim(timezone) <> ''),
  language_code TEXT NOT NULL DEFAULT 'ar' CHECK (language_code IN ('ar', 'en')),
  direction TEXT NOT NULL DEFAULT 'rtl' CHECK (direction IN ('rtl', 'ltr')),
  date_locale TEXT NOT NULL DEFAULT 'ar-YE' CHECK (btrim(date_locale) <> ''),
  updated_by UUID NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- الفهارس لتحسين أداء الاستعلامات والتقارير ومنع تكرار البريد باختلاف حالة الأحرف
CREATE INDEX IF NOT EXISTS idx_profiles_team_id ON public.profiles(team_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_profiles_email_lower ON public.profiles(lower(email));
CREATE UNIQUE INDEX IF NOT EXISTS uq_legacy_snapshots_email_lower ON public.legacy_import_snapshots(lower(legacy_email));
CREATE INDEX IF NOT EXISTS idx_tasks_scope_active ON public.tasks(scope, active);
CREATE INDEX IF NOT EXISTS idx_task_completions_task_id ON public.task_completions(task_id);
CREATE INDEX IF NOT EXISTS idx_completions_user_date ON public.task_completions(user_id, date_key DESC);
CREATE INDEX IF NOT EXISTS idx_achievements_user_date ON public.achievements(user_id, date_key DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_created_at ON public.notifications(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_scope_targets ON public.notifications(target_scope, target_team_id, target_user_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON public.admin_audit_logs(created_at DESC);
