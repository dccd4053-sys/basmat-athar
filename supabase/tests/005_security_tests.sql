-- ============================================================================
-- بصمة أثر | رفيق الإنجاز اليومي
-- 005_security_tests.sql: حزمة الاختبارات الأمنية الشاملة (PostgreSQL 17 & Supabase)
--
-- تنبيهات تنفيذية مهمة:
-- 1. يُنفّذ هذا الملف من حساب مسؤول قاعدة البيانات (SQL Editor / postgres) داخل
--    معاملة BEGIN ... ROLLBACK حتى لا تبقى حسابات أو بيانات تجريبية بعد الانتهاء.
-- 2. استرجاع المعاملة (ROLLBACK) يلغي الصفوف المُدرجة في الجداول (بما فيها auth.users)،
--    لكنه لا يُرجِع قيم التسلسلات (IDENTITY/SERIAL) ولا أي آثار خارجية خارج المعاملة
--    (مثل GoTrue webhooks إن وُجدت).
-- 3. تُفصل هنا اختبارات صلاحيات الجداول/الدوال (GRANT/REVOKE) عن اختبارات سياسات
--    الصفوف (RLS) والمحفزات (Triggers) عبر فحص SQLSTATE ورسائل الخطأ الدقيقة دون إخفاء.
-- 4. لا يعتمد هذا الملف على تعديل بيانات المشروع الحقيقية؛ إذ ينشئ مجموعات وحسابات
--    معزولة ببادئة __sec_test_.
-- ============================================================================

BEGIN;

DO $$
DECLARE
  -- هويات الاختبار المعزولة
  v_admin_id        UUID := 'a1000000-0000-4000-8000-000000000001';
  v_leader_t1       UUID := 'a1000000-0000-4000-8000-000000000002';
  v_second_leader   UUID := 'a1000000-0000-4000-8000-000000000003';
  v_member_a1       UUID := 'a1000000-0000-4000-8000-000000000004';
  v_member_a2       UUID := 'a1000000-0000-4000-8000-000000000005';
  v_member_b1       UUID := 'a1000000-0000-4000-8000-000000000006';
  v_pending_uid     UUID := 'a1000000-0000-4000-8000-000000000007';
  v_empty_email_uid UUID := 'a1000000-0000-4000-8000-000000000008';
  v_future_uid      UUID := 'a1000000-0000-4000-8000-000000000009';

  v_team1 TEXT := '__sec_test_team_1';
  v_team2 TEXT := '__sec_test_team_2';

  -- عدادات وتقارير PASS / FAIL
  v_total_tests  INT := 0;
  v_passed_tests INT := 0;
  v_failed_tests INT := 0;
  v_fail_list    TEXT := '';

  -- متغيرات مساعدة للفحص
  v_ok         BOOLEAN;
  v_count      INT;
  v_points     INT;
  v_err_state  TEXT;
  v_err_msg    TEXT;
  v_res        JSONB;
  v_personal_backup JSONB;
  v_full_backup     JSONB;
  v_today      DATE := public.app_local_today(NULL);
  v_app_tz     TEXT;
  v_leader_lbl TEXT;
  v_i          INT;
BEGIN
  -- =========================================================================
  -- 0. تجهيز بيئة الاختبار المعزولة دون المساس ببيانات المشروع الحقيقية
  -- =========================================================================
  INSERT INTO public.teams (id, name, description)
  VALUES
    (v_team1, 'مجموعة اختبار أمان 1', 'وصف سري للمجموعة 1'),
    (v_team2, 'مجموعة اختبار أمان 2', 'وصف سري للمجموعة 2')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.achievement_types (id, title, description, points, active)
  VALUES
    ('__sec_atype_active', 'نوع إنجاز اختباري مفعّل', 'مخصص للاختبار', 20, true),
    ('__sec_atype_inactive', 'نوع إنجاز اختباري معطّل', 'يجب إخفاؤه عن غير المدير', 30, false)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.tasks (id, title, description, scope, target_team_id, category, points, is_recurring_daily, active)
  VALUES
    ('__sec_task_unified', 'مهمة موحدة للاختبار', 'اختبار موحد', 'unified', NULL, 'sales', 20, true, true),
    ('__sec_task_unified_2', 'مهمة موحدة ثانية للاختبار', 'اختبار موحد 2', 'unified', NULL, 'followup', 15, true, true),
    ('__sec_task_t2', 'مهمة مجموعة 2 للاختبار', 'اختبار عزل المهام', 'team', v_team2, 'sales', 25, true, true)
  ON CONFLICT (id) DO NOTHING;

  -- أ.1: اختبار معالجة البريد الفارغ في handle_new_auth_user دون فشل أو إنشاء ملف غير صالح
  INSERT INTO auth.users (id, email, encrypted_password, email_confirmed_at, raw_user_meta_data, aud, role)
  VALUES (v_empty_email_uid, NULL, 'x', now(), '{"name":"بلا بريد"}', 'authenticated', 'authenticated')
  ON CONFLICT (id) DO NOTHING;

  SELECT count(*) INTO v_count FROM public.profiles WHERE id = v_empty_email_uid;
  v_total_tests := v_total_tests + 1;
  IF v_count = 0 THEN
    v_passed_tests := v_passed_tests + 1;
    RAISE NOTICE '[PASS] A1 | تجاهل البريد الفارغ عند التسجيل وعدم إنشاء ملف غير صالح';
  ELSE
    v_failed_tests := v_failed_tests + 1;
    v_fail_list := v_fail_list || E'\n- A1: أنشأ ملفاً شخصياً لحساب بلا بريد';
    RAISE WARNING '[FAIL] A1 | السبب: أنشأ ملفاً شخصياً لحساب بلا بريد إلكتروني';
  END IF;

  -- إنشاء مستخدمي الاختبار في auth.users والتحقق من تهيئة التريغر (member + pending + active=false)
  INSERT INTO auth.users (id, email, encrypted_password, email_confirmed_at, raw_user_meta_data, aud, role)
  VALUES
    (v_admin_id,      '__sec_admin@basmat.local',   'x', now(), '{"name":"مدير اختبار"}',      'authenticated', 'authenticated'),
    (v_leader_t1,     '__sec_leader1@basmat.local', 'x', now(), '{"name":"قائد 1 اختبار"}',   'authenticated', 'authenticated'),
    (v_second_leader, '__sec_leader2@basmat.local', 'x', now(), '{"name":"قائد 2 اختبار"}',   'authenticated', 'authenticated'),
    (v_member_a1,     '__sec_m_a1@basmat.local',    'x', now(), '{"name":"عضو أ1 اختبار"}',   'authenticated', 'authenticated'),
    (v_member_a2,     '__sec_m_a2@basmat.local',    'x', now(), '{"name":"عضو أ2 اختبار"}',   'authenticated', 'authenticated'),
    (v_member_b1,     '__sec_m_b1@basmat.local',    'x', now(), '{"name":"عضو ب1 اختبار"}',   'authenticated', 'authenticated'),
    (v_pending_uid,   '__sec_pending@basmat.local', 'x', now(), '{"name":"معلق اختبار"}',     'authenticated', 'authenticated')
  ON CONFLICT (id) DO NOTHING;

  SELECT count(*) INTO v_count
  FROM public.profiles
  WHERE id IN (v_admin_id, v_leader_t1, v_second_leader, v_member_a1, v_member_a2, v_member_b1, v_pending_uid)
    AND role = 'member' AND approval_status = 'pending' AND active = false AND joined_at = v_today;
  v_total_tests := v_total_tests + 1;
  IF v_count = 7 THEN
    v_passed_tests := v_passed_tests + 1;
    RAISE NOTICE '[PASS] A2 | إنشاء الملفات الافتراضية للحسابات الجديدة بصلاحية member وحالة pending';
  ELSE
    v_failed_tests := v_failed_tests + 1;
    v_fail_list := v_fail_list || E'\n- A2: تهيئة الحسابات الجديدة لم تلتزم member/pending';
    RAISE WARNING '[FAIL] A2 | السبب: لم تُهيأ كل الحسابات الـ 7 بصلاحية member وحالة pending';
  END IF;

  -- ترقية المدير الأول من جلسة DBA الموثوقة، ثم تهيئة البقية من جلسة المدير
  UPDATE public.profiles SET role = 'admin', approval_status = 'approved', active = true WHERE id = v_admin_id;

  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_id, 'role', 'authenticated', 'email', '__sec_admin@basmat.local', 'aud', 'authenticated')::text, true);

  UPDATE public.profiles SET role = 'leader', team_id = v_team1, approval_status = 'approved', active = true WHERE id IN (v_leader_t1, v_second_leader);
  UPDATE public.teams SET leader_id = v_leader_t1 WHERE id = v_team1;
  UPDATE public.profiles SET role = 'member', team_id = v_team1, approval_status = 'approved', active = true WHERE id IN (v_member_a1, v_member_a2);
  UPDATE public.profiles SET role = 'member', team_id = v_team2, approval_status = 'approved', active = true WHERE id = v_member_b1;

  INSERT INTO public.tasks (id, title, description, scope, target_team_id, category, points, is_recurring_daily, active, created_by)
  VALUES ('__sec_task_admin_t1', 'مهمة إدارية للمجموعة 1', 'أنشأها المدير ويجب ألا يعدلها القائد', 'team', v_team1, 'leadership', 25, true, true, v_admin_id)
  ON CONFLICT (id) DO NOTHING;

  -- =========================================================================
  -- ب. اختبارات فصل GRANT/REVOKE على مستوى الجداول والمخططات والدوال
  -- =========================================================================
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);

  -- B1: anon ليس لديه أي صلاحية جدولية على الجداول الأحد عشر، ولديه SELECT فقط على public_team_options
  v_ok := (
    NOT has_table_privilege('anon', 'public.teams', 'SELECT')
    AND NOT has_table_privilege('anon', 'public.profiles', 'SELECT')
    AND NOT has_table_privilege('anon', 'public.achievement_types', 'SELECT')
    AND NOT has_table_privilege('anon', 'public.tasks', 'SELECT')
    AND NOT has_table_privilege('anon', 'public.task_completions', 'SELECT')
    AND NOT has_table_privilege('anon', 'public.achievements', 'SELECT')
    AND NOT has_table_privilege('anon', 'public.notifications', 'SELECT')
    AND NOT has_table_privilege('anon', 'public.notification_reads', 'SELECT')
    AND NOT has_table_privilege('anon', 'public.legacy_import_snapshots', 'SELECT')
    AND NOT has_table_privilege('anon', 'public.admin_audit_logs', 'SELECT')
    AND NOT has_table_privilege('anon', 'public.app_settings', 'SELECT')
    AND NOT has_table_privilege('anon', 'public.app_settings', 'UPDATE')
    AND has_table_privilege('anon', 'public.public_team_options', 'SELECT')
    AND NOT has_table_privilege('anon', 'public.leader_team_profiles', 'SELECT')
  );
  v_total_tests := v_total_tests + 1;
  IF v_ok THEN
    v_passed_tests := v_passed_tests + 1;
    RAISE NOTICE '[PASS] B1 | عزل صلاحيات anon الجدولية تماماً مع السماح بقراءة public_team_options فقط';
  ELSE
    v_failed_tests := v_failed_tests + 1;
    v_fail_list := v_fail_list || E'\n- B1: توجد صلاحية جدولية زائدة لـ anon';
    RAISE WARNING '[FAIL] B1 | السبب: دور anon يمتلك صلاحية جدولية غير مصرح بها أو يفتقد public_team_options';
  END IF;

  -- B2: صلاحيات authenticated الدقيقة على مستوى GRANT/REVOKE (التمييز عن RLS)
  v_ok := (
    NOT has_table_privilege('authenticated', 'public.profiles', 'INSERT')
    AND NOT has_table_privilege('authenticated', 'public.profiles', 'DELETE')
    AND has_table_privilege('authenticated', 'public.profiles', 'UPDATE')
    AND NOT has_table_privilege('authenticated', 'public.task_completions', 'UPDATE')
    AND has_table_privilege('authenticated', 'public.task_completions', 'DELETE') -- متاح جدولياً للمدير ليحكمه RLS
    AND NOT has_table_privilege('authenticated', 'public.achievements', 'UPDATE')
    AND NOT has_table_privilege('authenticated', 'public.achievements', 'DELETE')
    AND NOT has_table_privilege('authenticated', 'public.notifications', 'UPDATE')
    AND NOT has_table_privilege('authenticated', 'public.notifications', 'DELETE')
    AND has_table_privilege('authenticated', 'public.admin_audit_logs', 'SELECT')
    AND NOT has_table_privilege('authenticated', 'public.admin_audit_logs', 'INSERT')
    AND NOT has_table_privilege('authenticated', 'public.admin_audit_logs', 'UPDATE')
    AND NOT has_table_privilege('authenticated', 'public.admin_audit_logs', 'DELETE')
    AND has_table_privilege('authenticated', 'public.app_settings', 'SELECT')
    AND has_table_privilege('authenticated', 'public.app_settings', 'UPDATE')
    AND NOT has_table_privilege('authenticated', 'public.app_settings', 'INSERT')
    AND NOT has_table_privilege('authenticated', 'public.app_settings', 'DELETE')
  );
  v_total_tests := v_total_tests + 1;
  IF v_ok THEN
    v_passed_tests := v_passed_tests + 1;
    RAISE NOTICE '[PASS] B2 | مصفوفة GRANT/REVOKE لدور authenticated مطابقة لمبدأ أقل صلاحية';
  ELSE
    v_failed_tests := v_failed_tests + 1;
    v_fail_list := v_fail_list || E'\n- B2: خلل في صلاحيات GRANT/REVOKE لدور authenticated';
    RAISE WARNING '[FAIL] B2 | السبب: توجد صلاحية جدولية زائدة أو ناقصة لـ authenticated';
  END IF;

  -- B3: المخطط internal_security والدوال الحساسة محجوبة عن PUBLIC و anon و authenticated، ومنح فقط الدوال الآمنة
  v_ok := (
    NOT has_schema_privilege('anon', 'internal_security', 'USAGE')
    AND NOT has_schema_privilege('authenticated', 'internal_security', 'USAGE')
    AND NOT has_function_privilege('anon', 'public.write_audit_log(text,text,text,text,jsonb,jsonb)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public.write_audit_log(text,text,text,text,jsonb,jsonb)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public.guard_profile_privilege_columns()', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public.guard_app_settings_integrity()', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public.guard_tasks_integrity()', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public.guard_team_leader_consistency()', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public.sync_team_leader_on_profile_change()', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'internal_security.issue_context_token(text)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'internal_security.is_trusted_dba_session()', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'internal_security.safe_date(text)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'internal_security.safe_int(text,int)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'internal_security.safe_bool(text,boolean)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'internal_security.safe_timestamptz(text,timestamptz)', 'EXECUTE')
    AND has_function_privilege('anon', 'public.get_app_settings()', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.get_app_settings()', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.app_local_timezone()', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.app_local_timezone()', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.app_local_today(text)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.app_local_today(text)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.claim_my_legacy_snapshot()', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.claim_my_legacy_snapshot()', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.import_my_personal_backup(jsonb)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.import_my_personal_backup(jsonb)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.restore_full_backup(jsonb)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.restore_full_backup(jsonb)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.is_user_in_my_team(uuid,boolean)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.is_user_in_my_team(uuid,boolean)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.leader_toggle_nomination(uuid,boolean)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.leader_toggle_nomination(uuid,boolean)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.undo_my_today_task_completion(text,date)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.undo_my_today_task_completion(text,date)', 'EXECUTE')
    AND (
      SELECT count(*)
      FROM pg_catalog.pg_policies
      WHERE schemaname = 'public'
        AND tablename IN (
          'teams', 'profiles', 'achievement_types', 'tasks', 'task_completions',
          'achievements', 'notifications', 'notification_reads',
          'legacy_import_snapshots', 'admin_audit_logs', 'app_settings'
        )
    ) = 26
    AND NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_policies
      WHERE schemaname = 'internal_security' AND tablename = 'hmac_keys'
    )
  );
  v_total_tests := v_total_tests + 1;
  IF v_ok THEN
    v_passed_tests := v_passed_tests + 1;
    RAISE NOTICE '[PASS] B3 | سحب صلاحيات USAGE/EXECUTE عن المخطط الأمني الداخلي والدوال الحساسة';
  ELSE
    v_failed_tests := v_failed_tests + 1;
    v_fail_list := v_fail_list || E'\n- B3: صلاحية EXECUTE/USAGE غير منضبطة للدوال الداخلية';
    RAISE WARNING '[FAIL] B3 | السبب: تسرب صلاحية تنفيذ/استخدام لدالة أو مخطط داخلي';
  END IF;

  -- =========================================================================
  -- ج. اختبارات عزل البيانات والوصول العام (anon / pending / member / leader)
  -- =========================================================================
  -- C1: anon يقرأ (id, name) من public_team_options ويُمنع عن teams مباشرة
  EXECUTE 'SET LOCAL ROLE anon';
  PERFORM set_config('request.jwt.claims', '', true);

  SELECT count(*) INTO v_count FROM public.public_team_options WHERE id IN (v_team1, v_team2);
  v_ok := (v_count = 2) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'public_team_options'
      AND column_name IN ('leader_id', 'description', 'created_at')
  );
  v_err_state := '';
  BEGIN
    PERFORM count(*) FROM public.teams;
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE;
  END;
  v_total_tests := v_total_tests + 1;
  IF v_ok AND v_err_state = '42501' THEN
    v_passed_tests := v_passed_tests + 1;
    RAISE NOTICE '[PASS] C1 | دور anon يقرأ (id, name) فقط من public_team_options ويُرفض (42501) على teams مباشرة';
  ELSE
    v_failed_tests := v_failed_tests + 1;
    v_fail_list := v_fail_list || format(E'\n- C1: ok=%s state=%s', v_ok, v_err_state);
    RAISE WARNING '[FAIL] C1 | السبب: خلل في عزل anon أو أعمدة public_team_options (ok=%, SQLSTATE=%)', v_ok, v_err_state;
  END IF;

  -- C2: الحساب قيد المراجعة (pending) معزول تماماً عبر RLS
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pending_uid, 'role', 'authenticated', 'email', '__sec_pending@basmat.local', 'aud', 'authenticated')::text, true);

  SELECT count(*) INTO v_count FROM public.tasks;
  v_ok := (v_count = 0);
  SELECT count(*) INTO v_count FROM public.profiles WHERE id <> v_pending_uid;
  v_ok := v_ok AND (v_count = 0);
  SELECT count(*) INTO v_count FROM public.leader_team_profiles;
  v_ok := v_ok AND (v_count = 0);

  UPDATE public.profiles SET name = 'تعديل مرفوض' WHERE id = v_pending_uid;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_ok := v_ok AND (v_count = 0);

  v_err_state := '';
  BEGIN
    PERFORM public.claim_my_legacy_snapshot();
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE;
  END;

  v_total_tests := v_total_tests + 1;
  IF v_ok AND v_err_state = 'P0001' THEN
    v_passed_tests := v_passed_tests + 1;
    RAISE NOTICE '[PASS] C2 | عزل الحساب قيد المراجعة ومنع التحديث أو استدعاء الترحيل (RLS + RPC)';
  ELSE
    v_failed_tests := v_failed_tests + 1;
    v_fail_list := v_fail_list || format(E'\n- C2: ok=%s state=%s', v_ok, v_err_state);
    RAISE WARNING '[FAIL] C2 | السبب: تسرب وصول للحساب المعلق (ok=%, state=%)', v_ok, v_err_state;
  END IF;

  -- C3: العضو أ1 معزول عن بيانات الآخرين وعن أنواع الإنجازات المعطلة وعن leader_team_profiles
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member_a1, 'role', 'authenticated', 'email', '__sec_m_a1@basmat.local', 'aud', 'authenticated')::text, true);

  SELECT count(*) INTO v_count FROM public.profiles WHERE id <> v_member_a1;
  v_ok := (v_count = 0);
  SELECT count(*) INTO v_count FROM public.leader_team_profiles;
  v_ok := v_ok AND (v_count = 0);
  SELECT count(*) INTO v_count FROM public.achievement_types WHERE id = '__sec_atype_inactive';
  v_ok := v_ok AND (v_count = 0);
  SELECT count(*) INTO v_count FROM public.teams WHERE id = v_team2;
  v_ok := v_ok AND (v_count = 0);

  v_err_state := '';
  BEGIN
    PERFORM public.leader_toggle_nomination(v_member_a2, true);
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE;
  END;
  v_ok := v_ok AND (v_err_state = 'P0001');

  v_total_tests := v_total_tests + 1;
  IF v_ok THEN
    v_passed_tests := v_passed_tests + 1;
    RAISE NOTICE '[PASS] C3 | عزل العضو عن بيانات الأعضاء الآخرين والأنواع المعطلة والمجموعات الأخرى ورفض ترشيحه';
  ELSE
    v_failed_tests := v_failed_tests + 1;
    v_fail_list := v_fail_list || E'\n- C3: تمكن العضو من رؤية سجلات أو استدعاء دالة خارج نطاقه';
    RAISE WARNING '[FAIL] C3 | السبب: تسرب بيانات أو صلاحية للعضو خارج نطاقه الشخصي';
  END IF;

  -- C4: القائد يقرأ بيانات فريقه التشغيلية عبر leader_team_profiles دون email/phone ويُحجب عن profiles الآخرين
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_leader_t1, 'role', 'authenticated', 'email', '__sec_leader1@basmat.local', 'aud', 'authenticated')::text, true);

  SELECT count(*) INTO v_count FROM public.profiles WHERE id <> v_leader_t1;
  v_ok := (v_count = 0); -- لا يقرأ email أو phone لأي عضو آخر من جدول profiles
  SELECT count(*) INTO v_count FROM public.leader_team_profiles WHERE team_id = v_team1;
  v_ok := v_ok AND (v_count = 4); -- القائدان والعضوان في المجموعة 1 فقط
  SELECT count(*) INTO v_count FROM public.leader_team_profiles WHERE team_id <> v_team1;
  v_ok := v_ok AND (v_count = 0);
  SELECT count(*) INTO v_count FROM public.teams WHERE id = v_team2;
  v_ok := v_ok AND (v_count = 0);
  v_ok := v_ok AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'leader_team_profiles'
      AND column_name IN ('email', 'phone', 'requested_team_id')
  );

  v_total_tests := v_total_tests + 1;
  IF v_ok THEN
    v_passed_tests := v_passed_tests + 1;
    RAISE NOTICE '[PASS] C4 | عزل القائد بمجموعته وإخفاء email/phone عنه عبر leader_team_profiles';
  ELSE
    v_failed_tests := v_failed_tests + 1;
    v_fail_list := v_fail_list || E'\n- C4: تسرب بيانات أو عدم اكتمال رؤية القائد لأعضاء فريقه';
    RAISE WARNING '[FAIL] C4 | السبب: خلل في نطاق رؤية القائد على profiles/leader_team_profiles/teams';
  END IF;

  -- =========================================================================
  -- د. اختبارات التعديل والصلاحيات وحماية HMAC ومنع الحذف المباشر للإتمامات
  -- =========================================================================
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member_a1, 'role', 'authenticated', 'email', '__sec_m_a1@basmat.local', 'aud', 'authenticated')::text, true);

  -- D1: منع العضو من تغيير role/team_id/active/approval_status/leadership_nominated
  v_err_state := '';
  BEGIN
    UPDATE public.profiles SET role = 'admin', team_id = v_team2, active = false WHERE id = v_member_a1;
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE;
  END;
  v_ok := (v_err_state = 'P0001');

  v_err_state := '';
  BEGIN
    UPDATE public.profiles SET leadership_nominated = true WHERE id = v_member_a1;
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE;
  END;
  v_ok := v_ok AND (v_err_state = 'P0001');

  -- السماح للعضو بتحديث أهدافه الشخصية ومنطقته الزمنية الصالحة فقط مع رفض المنطقة الزمنية غير الصالحة
  UPDATE public.profiles SET daily_outreach = 7, phone = '770000009', timezone = 'Asia/Aden' WHERE id = v_member_a1;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_ok := v_ok AND (v_count = 1);

  v_err_state := '';
  BEGIN
    UPDATE public.profiles SET timezone = 'Invalid/Timezone' WHERE id = v_member_a1;
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE;
  END;
  v_ok := v_ok AND (v_err_state = 'P0001');

  v_total_tests := v_total_tests + 1;
  IF v_ok THEN
    v_passed_tests := v_passed_tests + 1;
    RAISE NOTICE '[PASS] D1 | منع التصعيد الذاتي للعضو والسماح بتحديث الأهداف الشخصية فقط';
  ELSE
    v_failed_tests := v_failed_tests + 1;
    v_fail_list := v_fail_list || E'\n- D1: فشل منع التصعيد الذاتي أو تعطل تحديث الأهداف';
    RAISE WARNING '[FAIL] D1 | السبب: خلل في ضوابط تحديث العضو لملفه';
  END IF;

  -- D2: منع استغلال GUCs وتزوير HMAC والدوال الداخلية
  PERFORM set_config('app.bypass_profile_guard', 'true', true);
  PERFORM set_config('app.migration_mode', 'true', true);
  PERFORM set_config('app.allow_system_achievement', 'true', true);
  PERFORM set_config('app.ctx_sig_bypass_profile_guard', repeat('a', 64), true);
  PERFORM set_config('app.ctx_sig_audit_internal', repeat('b', 64), true);

  v_err_state := '';
  BEGIN
    UPDATE public.profiles SET role = 'admin' WHERE id = v_member_a1;
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE;
  END;
  v_ok := (v_err_state = 'P0001');

  v_err_state := '';
  BEGIN
    PERFORM public.write_audit_log('forged', 'profiles', v_member_a1::text, 'محاولة تزوير');
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE;
  END;
  v_ok := v_ok AND (v_err_state = '42501');

  v_err_state := '';
  BEGIN
    EXECUTE 'SELECT internal_security.issue_context_token(''bypass_profile_guard'')';
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE;
  END;
  v_ok := v_ok AND (v_err_state = '42501');

  PERFORM set_config('app.bypass_profile_guard', '', true);
  PERFORM set_config('app.migration_mode', '', true);
  PERFORM set_config('app.allow_system_achievement', '', true);
  PERFORM set_config('app.ctx_sig_bypass_profile_guard', '', true);
  PERFORM set_config('app.ctx_sig_audit_internal', '', true);

  v_total_tests := v_total_tests + 1;
  IF v_ok THEN
    v_passed_tests := v_passed_tests + 1;
    RAISE NOTICE '[PASS] D2 | صد محاولات تزوير GUCs وHMAC والدوال الداخلية الأمنية';
  ELSE
    v_failed_tests := v_failed_tests + 1;
    v_fail_list := v_fail_list || E'\n- D2: أمكن تجاوز الحماية عبر GUC مزور أو دالة داخلية';
    RAISE WARNING '[FAIL] D2 | السبب: نجحت محاولة تجاوز عبر GUC أو دالة داخلية';
  END IF;

  -- D3: القائد يُمنع من التحديث المباشر على profiles للغير، ويُرشّح عضو فريقه النشط حصراً عبر leader_toggle_nomination
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_leader_t1, 'role', 'authenticated', 'email', '__sec_leader1@basmat.local', 'aud', 'authenticated')::text, true);

  -- التحديث المباشر على profiles لأي حساب آخر محجوب عبر RLS (ROW_COUNT = 0)
  UPDATE public.profiles SET leadership_nominated = true WHERE id = v_member_a1;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_ok := (v_count = 0);

  UPDATE public.profiles SET leadership_nominated = true WHERE id = v_second_leader;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_ok := v_ok AND (v_count = 0);

  UPDATE public.profiles SET leadership_nominated = true WHERE id = v_member_b1;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_ok := v_ok AND (v_count = 0);

  -- الترشيح عبر الدالة المخصصة ينجح لعضو الفريق النشط فقط
  v_ok := v_ok AND public.leader_toggle_nomination(v_member_a1, true);
  SELECT count(*) INTO v_count FROM public.leader_team_profiles WHERE id = v_member_a1 AND leadership_nominated = true;
  v_ok := v_ok AND (v_count = 1);

  -- منع ترشيح قائد آخر أو عضو من فريق آخر أو حساب معلق
  v_err_state := '';
  BEGIN
    PERFORM public.leader_toggle_nomination(v_second_leader, true);
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE;
  END;
  v_ok := v_ok AND (v_err_state = 'P0001');

  v_err_state := '';
  BEGIN
    PERFORM public.leader_toggle_nomination(v_member_b1, true);
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE;
  END;
  v_ok := v_ok AND (v_err_state = 'P0001');

  v_err_state := '';
  BEGIN
    PERFORM public.leader_toggle_nomination(v_pending_uid, true);
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE;
  END;
  v_ok := v_ok AND (v_err_state = 'P0001');

  v_total_tests := v_total_tests + 1;
  IF v_ok THEN
    v_passed_tests := v_passed_tests + 1;
    RAISE NOTICE '[PASS] D3 | حجب التعديل المباشر لـ profiles عن القائد وحصر الترشيح في عضو فريقه النشط عبر RPC';
  ELSE
    v_failed_tests := v_failed_tests + 1;
    v_fail_list := v_fail_list || E'\n- D3: خلل في ضوابط ترشيح القائد أو إغلاق التعديل المباشر على profiles';
    RAISE WARNING '[FAIL] D3 | السبب: فشل تقييد تعديلات القائد أو دالة leader_toggle_nomination';
  END IF;

  -- D4: اتساق teams.leader_id مع profiles.team_id و role و active
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_id, 'role', 'authenticated', 'email', '__sec_admin@basmat.local', 'aud', 'authenticated')::text, true);

  v_ok := true;
  v_err_state := '';
  BEGIN
    UPDATE public.teams SET leader_id = v_member_a1 WHERE id = v_team1;
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE;
  END;
  v_ok := v_ok AND (v_err_state = 'P0001');

  v_err_state := '';
  BEGIN
    UPDATE public.teams SET leader_id = v_pending_uid WHERE id = v_team1;
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE;
  END;
  v_ok := v_ok AND (v_err_state = 'P0001');

  -- تخفيض دور القائد يفرّغ leader_id تلقائياً من teams ثم إعادة ربطه
  UPDATE public.profiles SET role = 'member' WHERE id = v_leader_t1;
  SELECT count(*) INTO v_count FROM public.teams WHERE id = v_team1 AND leader_id IS NULL;
  v_ok := v_ok AND (v_count = 1);

  UPDATE public.profiles SET role = 'leader' WHERE id = v_leader_t1;
  UPDATE public.teams SET leader_id = v_leader_t1 WHERE id = v_team1;
  SELECT count(*) INTO v_count FROM public.teams WHERE id = v_team1 AND leader_id = v_leader_t1;
  v_ok := v_ok AND (v_count = 1);

  v_total_tests := v_total_tests + 1;
  IF v_ok THEN
    v_passed_tests := v_passed_tests + 1;
    RAISE NOTICE '[PASS] D4 | فرض اتساق teams.leader_id مع profiles.team_id و role وحالة الاعتماد';
  ELSE
    v_failed_tests := v_failed_tests + 1;
    v_fail_list := v_fail_list || E'\n- D4: خلل في اتساق teams.leader_id مع profiles.team_id';
    RAISE WARNING '[FAIL] D4 | السبب: فشل منع ربط قائد غير مؤهل أو تصفير leader_id عند تغيير الدور';
  END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_leader_t1, 'role', 'authenticated', 'email', '__sec_leader1@basmat.local', 'aud', 'authenticated')::text, true);

  -- =========================================================================
  -- هـ. اختبارات المهام، احتساب النقاط، منع حذف العضو للإتمامات، والمزامنة
  -- =========================================================================
  -- E1: القائد ينشئ ويدير مهامه لمجموعته وأعضائه فقط، ويُمنع من الموحدة ومهام المدير ومجموعات أخرى وتزوير created_by
  INSERT INTO public.tasks (id, title, scope, target_team_id, category, points, scheduled_date, created_by)
  VALUES ('__sec_task_t1', 'مهمة مجموعة 1', 'team', v_team1, 'followup', 30, v_today, v_leader_t1);

  INSERT INTO public.tasks (id, title, scope, target_user_id, category, points, scheduled_date, created_by)
  VALUES ('__sec_task_m_a1', 'مهمة خاصة بالعضو أ1', 'member', v_member_a1, 'training', 15, v_today, v_leader_t1);

  INSERT INTO public.tasks (id, title, scope, target_user_id, category, points, scheduled_date, created_by)
  VALUES ('__sec_task_m_a2', 'مهمة خاصة بالعضو أ2', 'member', v_member_a2, 'training', 15, v_today, v_leader_t1);

  UPDATE public.tasks SET active = false WHERE id IN ('__sec_task_t1', '__sec_task_m_a1');
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_ok := (v_count = 2);
  UPDATE public.tasks SET active = true WHERE id IN ('__sec_task_t1', '__sec_task_m_a1');

  -- منع القائد من انتحال created_by عند الإنشاء أو تغييره عند التحديث (P0001)
  v_err_state := '';
  BEGIN
    INSERT INTO public.tasks (id, title, scope, target_team_id, category, points, created_by)
    VALUES ('__sec_task_spoof', 'انتحال منشئ', 'team', v_team1, 'sales', 10, v_admin_id);
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE;
  END;
  v_ok := v_ok AND (v_err_state = 'P0001');

  v_err_state := '';
  BEGIN
    UPDATE public.tasks SET created_by = v_admin_id WHERE id = '__sec_task_t1';
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE;
  END;
  v_ok := v_ok AND (v_err_state = 'P0001');

  -- منع القائد من إنشاء مهمة موحدة أو لمجموعة أخرى أو لعضو في مجموعة أخرى (RLS 42501)
  v_err_state := ''; v_err_msg := '';
  BEGIN
    INSERT INTO public.tasks (id, title, scope, category, points, is_recurring_daily, created_by)
    VALUES ('__sec_task_bad1', 'موحدة مرفوضة', 'unified', 'sales', 10, true, v_leader_t1);
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE; v_err_msg := SQLERRM;
  END;
  v_ok := v_ok AND (v_err_state = '42501' AND v_err_msg ILIKE '%row-level security%');

  v_err_state := ''; v_err_msg := '';
  BEGIN
    INSERT INTO public.tasks (id, title, scope, target_team_id, category, points, created_by)
    VALUES ('__sec_task_bad2', 'فريق آخر', 'team', v_team2, 'sales', 10, v_leader_t1);
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE; v_err_msg := SQLERRM;
  END;
  v_ok := v_ok AND (v_err_state = '42501' AND v_err_msg ILIKE '%row-level security%');

  v_err_state := ''; v_err_msg := '';
  BEGIN
    INSERT INTO public.tasks (id, title, scope, target_user_id, category, points, created_by)
    VALUES ('__sec_task_bad3', 'عضو فريق آخر', 'member', v_member_b1, 'sales', 10, v_leader_t1);
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE; v_err_msg := SQLERRM;
  END;
  v_ok := v_ok AND (v_err_state = '42501' AND v_err_msg ILIKE '%row-level security%');

  -- منع القائد من رؤية مهمة مجموعة 2 أو تعديل/حذف مهمة موحدة أو مهمة مجموعة 2 أو مهمة أنشأها المدير لمجموعته
  SELECT count(*) INTO v_count FROM public.tasks WHERE id = '__sec_task_t2';
  v_ok := v_ok AND (v_count = 0);

  UPDATE public.tasks SET title = 'اختراق' WHERE id IN ('__sec_task_unified', '__sec_task_t2', '__sec_task_admin_t1');
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_ok := v_ok AND (v_count = 0);

  DELETE FROM public.tasks WHERE id IN ('__sec_task_unified', '__sec_task_t2', '__sec_task_admin_t1');
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_ok := v_ok AND (v_count = 0);

  -- القائد يستطيع حذف مهمة مؤقتة أنشأها لمجموعته
  INSERT INTO public.tasks (id, title, scope, target_team_id, category, points, scheduled_date, created_by)
  VALUES ('__sec_task_t1_del', 'مهمة مؤقتة للحذف', 'team', v_team1, 'training', 10, v_today, v_leader_t1);
  DELETE FROM public.tasks WHERE id = '__sec_task_t1_del';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_ok := v_ok AND (v_count = 1);

  v_total_tests := v_total_tests + 1;
  IF v_ok THEN
    v_passed_tests := v_passed_tests + 1;
    RAISE NOTICE '[PASS] E1 | إدارة القائد لمهامه فقط ومنعه من الموحدة ومهام المدير والمجموعات الأخرى وتزوير created_by';
  ELSE
    v_failed_tests := v_failed_tests + 1;
    v_fail_list := v_fail_list || E'\n- E1: خلل في سياسات القائد أو حماية created_by على tasks';
    RAISE WARNING '[FAIL] E1 | السبب: لم تنطبق حدود القائد أو حماية created_by بدقة على المهام';
  END IF;

  -- E2: العضو أ1 يتمم مهمة، والقائد يرى إنجازات فريقه فقط، والعضو يُمنع من الحذف المباشر ويُسمح له بالتراجع اليومي عبر RPC
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member_a1, 'role', 'authenticated', 'email', '__sec_m_a1@basmat.local', 'aud', 'authenticated')::text, true);

  INSERT INTO public.task_completions (id, task_id, user_id, date_key, points_earned, note)
  VALUES ('__sec_comp_a1', '__sec_task_unified', v_member_a1, v_today, 9999, 'اختبار نقاط');
  SELECT points_earned INTO v_points FROM public.task_completions WHERE id = '__sec_comp_a1';
  SELECT count(*) INTO v_count FROM public.achievements WHERE source_completion_id = '__sec_comp_a1' AND points = 20 AND source = 'task';
  v_ok := (v_points = 20 AND v_count = 1);

  -- التحقق من أن القائد يقرأ إتمام وإنجاز عضو فريقه عبر is_user_in_my_team رغم حجب جدول profiles
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_leader_t1, 'role', 'authenticated', 'email', '__sec_leader1@basmat.local', 'aud', 'authenticated')::text, true);
  SELECT count(*) INTO v_count FROM public.task_completions WHERE id = '__sec_comp_a1';
  v_ok := v_ok AND (v_count = 1);
  SELECT count(*) INTO v_count FROM public.achievements WHERE source_completion_id = '__sec_comp_a1';
  v_ok := v_ok AND (v_count = 1);

  -- العودة للعضو أ1: منع إدراج إتمام أو إنجاز لحساب آخر (RLS 42501)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member_a1, 'role', 'authenticated', 'email', '__sec_m_a1@basmat.local', 'aud', 'authenticated')::text, true);
  v_err_state := ''; v_err_msg := '';
  BEGIN
    INSERT INTO public.task_completions (id, task_id, user_id, date_key, points_earned)
    VALUES ('__sec_comp_bad', '__sec_task_unified', v_member_a2, v_today, 20);
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE; v_err_msg := SQLERRM;
  END;
  v_ok := v_ok AND (v_err_state = '42501' AND v_err_msg ILIKE '%row-level security%');

  v_err_state := ''; v_err_msg := '';
  BEGIN
    INSERT INTO public.achievements (id, user_id, achievement_type_id, title, category, points, date_key, source)
    VALUES ('__sec_ach_bad', v_member_a2, '__sec_atype_active', 'تزوير', 'sales', 20, v_today, 'manual');
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE; v_err_msg := SQLERRM;
  END;
  v_ok := v_ok AND (v_err_state = '42501' AND v_err_msg ILIKE '%row-level security%');

  -- التحقق من أهلية المستخدم للمهمة حسب الفريق والمستخدم المستهدف والنطاق الزمني (P0001)
  v_err_state := '';
  BEGIN
    INSERT INTO public.task_completions (id, task_id, user_id, date_key, points_earned)
    VALUES ('__sec_comp_wrong_team', '__sec_task_t2', v_member_a1, v_today, 25);
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE;
  END;
  v_ok := v_ok AND (v_err_state = 'P0001');

  v_err_state := '';
  BEGIN
    INSERT INTO public.task_completions (id, task_id, user_id, date_key, points_earned)
    VALUES ('__sec_comp_wrong_user', '__sec_task_m_a2', v_member_a1, v_today, 15);
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE;
  END;
  v_ok := v_ok AND (v_err_state = 'P0001');

  v_err_state := '';
  BEGIN
    INSERT INTO public.task_completions (id, task_id, user_id, date_key, points_earned)
    VALUES ('__sec_comp_backdate', '__sec_task_unified', v_member_a1, v_today - 30, 20);
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE;
  END;
  v_ok := v_ok AND (v_err_state = 'P0001');

  -- منع العضو من حذف إتمامه مباشرةً عبر RLS (يمتلك DELETE grant لكن RLS يمنعه: ROW_COUNT = 0)
  DELETE FROM public.task_completions WHERE id = '__sec_comp_a1';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_ok := v_ok AND (v_count = 0);

  -- منع تعديل النقاط (سحب UPDATE جدولياً يمنع 42501)
  v_err_state := '';
  BEGIN
    UPDATE public.task_completions SET points_earned = 999 WHERE id = '__sec_comp_a1';
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE;
  END;
  v_ok := v_ok AND (v_err_state = '42501');

  -- منع التراجع ليوم سابق عبر undo_my_today_task_completion، والسماح لليوم الحالي مع حذف الإنجاز المتزامن
  v_err_state := '';
  BEGIN
    PERFORM public.undo_my_today_task_completion('__sec_task_unified', v_today - 1);
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE;
  END;
  v_ok := v_ok AND (v_err_state = 'P0001');

  v_ok := v_ok AND public.undo_my_today_task_completion('__sec_task_unified', v_today);
  SELECT count(*) INTO v_count FROM public.achievements WHERE source_completion_id = '__sec_comp_a1';
  v_ok := v_ok AND (v_count = 0);

  -- إعادة تسجيل الإتمام ليستكمل الاختبار E3 فحص حذف المدير
  INSERT INTO public.task_completions (id, task_id, user_id, date_key, points_earned, note)
  VALUES ('__sec_comp_a1', '__sec_task_unified', v_member_a1, v_today, 0, 'اختبار نقاط');

  v_total_tests := v_total_tests + 1;
  IF v_ok THEN
    v_passed_tests := v_passed_tests + 1;
    RAISE NOTICE '[PASS] E2 | نقاط الخادم ورؤية القائد ومنع الحذف المباشر مع التراجع اليومي الآمن';
  ELSE
    v_failed_tests := v_failed_tests + 1;
    v_fail_list := v_fail_list || E'\n- E2: خلل في حماية إتمام المهام أو رؤية القائد أو التراجع اليومي';
    RAISE WARNING '[FAIL] E2 | السبب: فشل التحقق من نقاط المهام أو رؤية القائد أو التراجع اليومي';
  END IF;

  -- E3: احتساب نقاط الإنجاز الميداني والحد اليومي (5) وحذف الإتمام بواسطة المدير مع مزامنة الحذف
  INSERT INTO public.achievements (id, user_id, achievement_type_id, title, category, points, date_key, source)
  VALUES ('__sec_ach_1', v_member_a1, '__sec_atype_active', 'إنجاز 1', 'sales', 9999, v_today, 'manual');
  SELECT points INTO v_points FROM public.achievements WHERE id = '__sec_ach_1';
  v_ok := (v_points = 20);

  FOR v_i IN 2..5 LOOP
    INSERT INTO public.achievements (id, user_id, achievement_type_id, title, category, points, date_key, source)
    VALUES ('__sec_ach_' || v_i, v_member_a1, '__sec_atype_active', 'إنجاز ' || v_i, 'sales', 1, v_today, 'manual');
  END LOOP;

  v_err_state := '';
  BEGIN
    INSERT INTO public.achievements (id, user_id, achievement_type_id, title, category, points, date_key, source)
    VALUES ('__sec_ach_6', v_member_a1, '__sec_atype_active', 'سادس مرفوض', 'sales', 1, v_today, 'manual');
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE;
  END;
  v_ok := v_ok AND (v_err_state = 'P0001');

  -- منع العضو من تسجيل إنجاز يدوي بتاريخ قديم خارج نافذة اليوم الحالي
  v_err_state := '';
  BEGIN
    INSERT INTO public.achievements (id, user_id, achievement_type_id, title, category, points, date_key, source)
    VALUES ('__sec_ach_backdate', v_member_a1, '__sec_atype_active', 'تاريخ قديم مرفوض', 'sales', 20, v_today - 30, 'manual');
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE;
  END;
  v_ok := v_ok AND (v_err_state = 'P0001');

  -- المدير فقط يحذف إتمام المهمة -> يجب أن يُحذف الإنجاز المرتبط تلقائياً عبر التريغر
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_id, 'role', 'authenticated', 'email', '__sec_admin@basmat.local', 'aud', 'authenticated')::text, true);
  DELETE FROM public.task_completions WHERE id = '__sec_comp_a1';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_ok := v_ok AND (v_count = 1);
  SELECT count(*) INTO v_count FROM public.achievements WHERE source_completion_id = '__sec_comp_a1';
  v_ok := v_ok AND (v_count = 0);

  -- حذف نوع الإنجاز يحافظ على نقاط الإنجاز المسجل (ON DELETE SET NULL)
  DELETE FROM public.achievement_types WHERE id = '__sec_atype_active';
  SELECT points INTO v_points FROM public.achievements WHERE id = '__sec_ach_1';
  v_ok := v_ok AND (v_points = 20);

  v_total_tests := v_total_tests + 1;
  IF v_ok THEN
    v_passed_tests := v_passed_tests + 1;
    RAISE NOTICE '[PASS] E3 | فرض نقاط الكتالوج والحد اليومي ومزامنة الحذف للمدير مع ON DELETE SET NULL';
  ELSE
    v_failed_tests := v_failed_tests + 1;
    v_fail_list := v_fail_list || E'\n- E3: خلل في الحد اليومي أو مزامنة الحذف أو ON DELETE SET NULL';
    RAISE WARNING '[FAIL] E3 | السبب: فشل إحدى قواعد الإنجازات أو مزامنة حذف الإتمام';
  END IF;

  -- =========================================================================
  -- و. اختبارات الإشعارات وخصوصية النطاقات (all / team / user)
  -- =========================================================================
  -- المدير يرسل إشعاراً عاماً + إشعاراً خاصاً للعضو أ1
  INSERT INTO public.notifications (id, title, message, type, target_scope, sender_id, sender_name)
  VALUES ('__sec_n_all', 'تعميم عام', 'رسالة للجميع', 'directive', 'all', v_admin_id, 'المدير العام');

  INSERT INTO public.notifications (id, title, message, type, target_scope, target_user_id, sender_id, sender_name)
  VALUES ('__sec_n_priv_admin', 'خاص من المدير', 'رسالة سرية للعضو أ1', 'directive', 'user', v_member_a1, v_admin_id, 'المدير العام');

  -- القائد يرسل إشعاراً للمجموعة 1 فقط ويُمنع من all ومن المجموعة 2
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_leader_t1, 'role', 'authenticated', 'email', '__sec_leader1@basmat.local', 'aud', 'authenticated')::text, true);

  INSERT INTO public.notifications (id, title, message, type, target_scope, target_team_id, sender_id, sender_name)
  VALUES ('__sec_n_t1', 'توجيه للمجموعة 1', 'خطة المجموعة', 'directive', 'team', v_team1, v_leader_t1, 'قائد 1');

  INSERT INTO public.notifications (id, title, message, type, target_scope, target_user_id, sender_id, sender_name)
  VALUES ('__sec_n_leader_a1', 'تشجيع للعضو أ1', 'عمل رائع', 'encouragement', 'user', v_member_a1, v_leader_t1, 'قائد 1');

  -- القائد يرى ما أرسله لعضو فريقه ولا يرى الإشعار الخاص الذي أرسله المدير لعضو في مجموعته!
  SELECT count(*) INTO v_count FROM public.notifications WHERE id = '__sec_n_leader_a1';
  v_ok := (v_count = 1);
  SELECT count(*) INTO v_count FROM public.notifications WHERE id = '__sec_n_priv_admin';
  v_ok := v_ok AND (v_count = 0);

  v_err_state := ''; v_err_msg := '';
  BEGIN
    INSERT INTO public.notifications (id, title, message, type, target_scope, sender_id, sender_name)
    VALUES ('__sec_n_bad_all', 'تعميم مرفوض', 'غير مصرح', 'directive', 'all', v_leader_t1, 'قائد 1');
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE; v_err_msg := SQLERRM;
  END;
  v_ok := v_ok AND (v_err_state = '42501' AND v_err_msg ILIKE '%row-level security%');

  v_err_state := ''; v_err_msg := '';
  BEGIN
    INSERT INTO public.notifications (id, title, message, type, target_scope, target_user_id, sender_id, sender_name)
    VALUES ('__sec_n_bad_b1', 'خاص لعضو فريق آخر', 'غير مصرح', 'encouragement', 'user', v_member_b1, v_leader_t1, 'قائد 1');
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE; v_err_msg := SQLERRM;
  END;
  v_ok := v_ok AND (v_err_state = '42501' AND v_err_msg ILIKE '%row-level security%');

  -- العضو أ1 يقرأ العام + فريقه + الخاص به، ويُمنع من إرسال الإشعارات (RLS 42501)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member_a1, 'role', 'authenticated', 'email', '__sec_m_a1@basmat.local', 'aud', 'authenticated')::text, true);
  SELECT count(*) INTO v_count FROM public.notifications WHERE id IN ('__sec_n_all', '__sec_n_t1', '__sec_n_priv_admin', '__sec_n_leader_a1');
  v_ok := v_ok AND (v_count = 4);

  v_err_state := ''; v_err_msg := '';
  BEGIN
    INSERT INTO public.notifications (id, title, message, type, target_scope, target_team_id, sender_id, sender_name)
    VALUES ('__sec_n_bad_member', 'إشعار مرفوض من عضو', 'غير مصرح', 'encouragement', 'team', v_team1, v_member_a1, 'عضو أ1');
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE; v_err_msg := SQLERRM;
  END;
  v_ok := v_ok AND (v_err_state = '42501' AND v_err_msg ILIKE '%row-level security%');

  -- العضو أ2 لا يرى الخاص بـ أ1؛ العضو ب1 لا يرى إشعار الفريق 1 ولا يعلّمه كمقروء
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member_a2, 'role', 'authenticated', 'email', '__sec_m_a2@basmat.local', 'aud', 'authenticated')::text, true);
  SELECT count(*) INTO v_count FROM public.notifications WHERE id = '__sec_n_priv_admin';
  v_ok := v_ok AND (v_count = 0);

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member_b1, 'role', 'authenticated', 'email', '__sec_m_b1@basmat.local', 'aud', 'authenticated')::text, true);
  SELECT count(*) INTO v_count FROM public.notifications WHERE id IN ('__sec_n_t1', '__sec_n_priv_admin');
  v_ok := v_ok AND (v_count = 0);

  v_err_state := ''; v_err_msg := '';
  BEGIN
    INSERT INTO public.notification_reads (notification_id, user_id) VALUES ('__sec_n_t1', v_member_b1);
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE; v_err_msg := SQLERRM;
  END;
  v_ok := v_ok AND (v_err_state = '42501' AND v_err_msg ILIKE '%row-level security%');

  v_total_tests := v_total_tests + 1;
  IF v_ok THEN
    v_passed_tests := v_passed_tests + 1;
    RAISE NOTICE '[PASS] F1 | خصوصية الإشعارات (all / team / user) وحجب الخاص عن القائد والغير';
  ELSE
    v_failed_tests := v_failed_tests + 1;
    v_fail_list := v_fail_list || E'\n- F1: تسرب في رؤية أو إرسال أو تعليم قراءة الإشعارات';
    RAISE WARNING '[FAIL] F1 | السبب: خلل في عزل الإشعارات حسب النطاق والمستهدفين';
  END IF;

  -- =========================================================================
  -- ز. الجداول الحساسة، الاستيراد الشخصي، الاستعادة، والتدقيق
  -- =========================================================================
  -- G1: القائد والعضو يُمنعان من legacy_import_snapshots و admin_audit_logs
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_leader_t1, 'role', 'authenticated', 'email', '__sec_leader1@basmat.local', 'aud', 'authenticated')::text, true);
  SELECT count(*) INTO v_count FROM public.legacy_import_snapshots;
  v_ok := (v_count = 0);
  SELECT count(*) INTO v_count FROM public.admin_audit_logs;
  v_ok := v_ok AND (v_count = 0);

  v_err_state := ''; v_err_msg := '';
  BEGIN
    INSERT INTO public.legacy_import_snapshots (legacy_email, legacy_name) VALUES ('__sec_fake@basmat.local', 'اختراق');
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE; v_err_msg := SQLERRM;
  END;
  v_ok := v_ok AND (v_err_state = '42501' AND v_err_msg ILIKE '%row-level security%');

  v_total_tests := v_total_tests + 1;
  IF v_ok THEN
    v_passed_tests := v_passed_tests + 1;
    RAISE NOTICE '[PASS] G1 | منع القائد والعضو من الوصول أو الإدراج في الجداول الإدارية الحساسة';
  ELSE
    v_failed_tests := v_failed_tests + 1;
    v_fail_list := v_fail_list || E'\n- G1: تمكن غير المدير من الوصول إلى legacy_import_snapshots أو admin_audit_logs';
    RAISE WARNING '[FAIL] G1 | السبب: تسرب وصول إلى الجداول الإدارية الحساسة';
  END IF;

  -- G2: الاستيراد الشخصي: منع الانتحال وتقييد النقاط وتجاهل source='task' ومنع غير المدير من الاستعادة
  v_personal_backup := jsonb_build_object(
    'users', jsonb_build_array(jsonb_build_object('id', 'old_a1', 'email', '__sec_m_a1@basmat.local')),
    'completions', jsonb_build_array(jsonb_build_object('taskId', '__sec_task_unified_2', 'userId', 'old_a1', 'dateKey', (v_today - 1)::text, 'pointsEarned', 999)),
    'achievements', jsonb_build_array(
      jsonb_build_object('userId', 'old_a1', 'title', 'مهمة مكررة', 'source', 'task', 'points', 20, 'dateKey', (v_today - 1)::text),
      jsonb_build_object('userId', 'old_a1', 'title', 'إنجاز شخصي مرحل', 'source', 'manual', 'points', 999, 'dateKey', (v_today - 1)::text)
    )
  );

  -- ب1 ينتحل ملف أ1 -> مرفوض
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member_b1, 'role', 'authenticated', 'email', '__sec_m_b1@basmat.local', 'aud', 'authenticated')::text, true);
  v_err_state := '';
  BEGIN
    PERFORM public.import_my_personal_backup(v_personal_backup);
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE;
  END;
  v_ok := (v_err_state = 'P0001');

  -- أ1 يستورد ملفه -> نقاط المهمة 15 واليدوي مقيد بسقف 40 ولا يتكرر عند الإعادة
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member_a1, 'role', 'authenticated', 'email', '__sec_m_a1@basmat.local', 'aud', 'authenticated')::text, true);
  v_res := public.import_my_personal_backup(v_personal_backup);
  v_ok := v_ok AND ((v_res ->> 'imported_completions')::int = 1 AND (v_res ->> 'imported_achievements')::int = 1);
  SELECT points_earned INTO v_points FROM public.task_completions WHERE user_id = v_member_a1 AND task_id = '__sec_task_unified_2' AND date_key = v_today - 1;
  v_ok := v_ok AND (v_points = 15);
  SELECT points INTO v_points FROM public.achievements WHERE user_id = v_member_a1 AND title = 'إنجاز شخصي مرحل';
  v_ok := v_ok AND (v_points = 40);

  v_res := public.import_my_personal_backup(v_personal_backup);
  v_ok := v_ok AND ((v_res ->> 'imported_completions')::int = 0 AND (v_res ->> 'imported_achievements')::int = 0);

  -- رفض التاريخ المستحيل (2025-02-30) بأمان عبر P0001 دون خطأ SQL غير مضبوط
  v_err_state := '';
  BEGIN
    PERFORM public.import_my_personal_backup(jsonb_build_object(
      'users', jsonb_build_array(jsonb_build_object('id', 'old_a1', 'email', '__sec_m_a1@basmat.local')),
      'completions', jsonb_build_array(jsonb_build_object('taskId', '__sec_task_unified_2', 'userId', 'old_a1', 'dateKey', '2025-02-30'))
    ));
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE;
  END;
  v_ok := v_ok AND (v_err_state = 'P0001');

  -- منع العضو من restore_full_backup
  v_err_state := '';
  BEGIN
    PERFORM public.restore_full_backup('{}'::jsonb);
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE;
  END;
  v_ok := v_ok AND (v_err_state = 'P0001');

  v_total_tests := v_total_tests + 1;
  IF v_ok THEN
    v_passed_tests := v_passed_tests + 1;
    RAISE NOTICE '[PASS] G2 | أمان الاستيراد الشخصي ومنع الانتحال وتقييد النقاط وحجب restore_full_backup';
  ELSE
    v_failed_tests := v_failed_tests + 1;
    v_fail_list := v_fail_list || E'\n- G2: خلل في ضوابط الاستيراد الشخصي أو منع الاستعادة';
    RAISE WARNING '[FAIL] G2 | السبب: فشل أحد قيود import_my_personal_backup أو restore_full_backup';
  END IF;

  -- G3: الاستعادة الكاملة للمدير دون منح admin تلقائياً + المطالبة بالسجل المرحّل (مع رفض مهام الفرق الأخرى) + حصانة سجل التدقيق
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_id, 'role', 'authenticated', 'email', '__sec_admin@basmat.local', 'aud', 'authenticated')::text, true);

  v_full_backup := jsonb_build_object(
    'teams', jsonb_build_array(jsonb_build_object('id', v_team1, 'name', 'مجموعة اختبار أمان 1', 'description', 'وصف')),
    'users', jsonb_build_array(
      jsonb_build_object('id', 'leg_a1', 'name', 'عضو أ1', 'email', '__sec_m_a1@basmat.local', 'role', 'admin', 'teamId', v_team1),
      jsonb_build_object('id', 'leg_future', 'name', 'عضو مستقبلي', 'email', '__sec_future@basmat.local', 'role', 'admin', 'teamId', v_team1)
    ),
    'tasks', jsonb_build_array(),
    'completions', jsonb_build_array(
      jsonb_build_object('taskId', '__sec_task_unified', 'userId', 'leg_future', 'dateKey', (v_today - 1)::text, 'pointsEarned', 999),
      jsonb_build_object('taskId', '__sec_task_t2', 'userId', 'leg_future', 'dateKey', (v_today - 1)::text, 'pointsEarned', 25)
    ),
    'achievements', jsonb_build_array(
      jsonb_build_object('userId', 'leg_future', 'title', 'إنجاز مستقبلي مرحل', 'category', 'sales', 'points', 25, 'dateKey', (v_today - 1)::text, 'source', 'manual'),
      jsonb_build_object('userId', 'leg_a1', 'title', 'تاريخ تالف متجاهل', 'category', 'sales', 'points', 'bad_int', 'dateKey', '2025-02-30', 'source', 'manual')
    ),
    'notifications', jsonb_build_array(
      jsonb_build_object('id', '__sec_n_rest_priv', 'title', 'خاص مستعاد', 'message', 'خاص بأ1', 'type', 'directive', 'targetScope', 'user', 'targetUserId', 'leg_a1')
    )
  );

  v_res := public.restore_full_backup(v_full_backup);
  v_ok := ((v_res ->> 'staged_snapshots')::int = 1)
    AND NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_member_a1 AND role = 'admin')
    AND EXISTS (SELECT 1 FROM public.legacy_import_snapshots WHERE legacy_email = '__sec_future@basmat.local' AND intended_role = 'member')
    AND EXISTS (SELECT 1 FROM public.notifications WHERE id = '__sec_n_rest_priv' AND target_scope = 'user' AND target_user_id = v_member_a1);

  -- تسجيل العضو المستقبلي واعتماده ثم مطالبته بسجله لمرة واحدة فقط (مع تجاهل مهمة المجموعة الأخرى __sec_task_t2)
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  INSERT INTO auth.users (id, email, encrypted_password, email_confirmed_at, raw_user_meta_data, aud, role)
  VALUES (v_future_uid, '__sec_future@basmat.local', 'x', now(), '{"name":"عضو مستقبلي"}', 'authenticated', 'authenticated')
  ON CONFLICT (id) DO NOTHING;
  UPDATE public.profiles SET approval_status = 'approved', active = true, team_id = v_team1 WHERE id = v_future_uid;

  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_future_uid, 'role', 'authenticated', 'email', '__sec_future@basmat.local', 'aud', 'authenticated')::text, true);

  v_res := public.claim_my_legacy_snapshot();
  v_ok := v_ok AND ((v_res ->> 'claimed')::boolean IS TRUE AND (v_res ->> 'completions')::int = 1 AND (v_res ->> 'achievements')::int = 1);
  v_ok := v_ok AND NOT EXISTS (SELECT 1 FROM public.task_completions WHERE user_id = v_future_uid AND task_id = '__sec_task_t2');
  v_res := public.claim_my_legacy_snapshot();
  v_ok := v_ok AND ((v_res ->> 'claimed')::boolean IS FALSE);

  -- المدير يرى سجل التدقيق ولكن يُمنع من حذفه أو تعديله
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_id, 'role', 'authenticated', 'email', '__sec_admin@basmat.local', 'aud', 'authenticated')::text, true);
  SELECT count(*) INTO v_count FROM public.admin_audit_logs;
  v_ok := v_ok AND (v_count >= 1);

  v_err_state := '';
  BEGIN
    DELETE FROM public.admin_audit_logs;
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE;
  END;
  v_ok := v_ok AND (v_err_state IN ('42501', 'P0001'));

  v_err_state := '';
  BEGIN
    UPDATE public.admin_audit_logs SET summary = 'تعديل مرفوض';
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE;
  END;
  v_ok := v_ok AND (v_err_state IN ('42501', 'P0001'));

  -- التحقق من محفز منع التعديل والحذف المباشر حتى في جلسة DBA (P0001)
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  v_err_state := '';
  BEGIN
    DELETE FROM public.admin_audit_logs WHERE id = (SELECT max(id) FROM public.admin_audit_logs);
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE;
  END;
  v_ok := v_ok AND (v_err_state = 'P0001');

  v_total_tests := v_total_tests + 1;
  IF v_ok THEN
    v_passed_tests := v_passed_tests + 1;
    RAISE NOTICE '[PASS] G3 | سلامة الاستعادة الكاملة والمطالبة بالسجل المرحل وحصانة admin_audit_logs';
  ELSE
    v_failed_tests := v_failed_tests + 1;
    v_fail_list := v_fail_list || E'\n- G3: فشل اختبار الاستعادة أو المطالبة أو حصانة سجل التدقيق';
    RAISE WARNING '[FAIL] G3 | السبب: فشل أحد ضوابط الاستعادة أو التدقيق';
  END IF;

  -- =========================================================================
  -- ح. الإعدادات العامة، الهوية الافتراضية (بشير العامري)، وبيئة اليمن (Asia/Aden & YER)
  -- =========================================================================
  -- H1: التحقق الكامل من القيم الافتراضية (اليمن / فريق بصمة أثر / بشير العامري) وحماية تعديل app_settings ورفض العناوين الفارغة
  EXECUTE 'SET LOCAL ROLE anon';
  PERFORM set_config('request.jwt.claims', '', true);
  DECLARE
    v_settings RECORD;
  BEGIN
    SELECT * INTO v_settings FROM public.get_app_settings();
    v_ok := FOUND
      AND v_settings.app_name = 'بصمة أثر | رفيق الإنجاز اليومي'
      AND v_settings.team_name = 'فريق بصمة أثر'
      AND v_settings.team_leader_name = 'بشير العامري'
      AND v_settings.country_name = 'اليمن'
      AND v_settings.country_code = 'YE'
      AND v_settings.currency_name = 'الريال اليمني'
      AND v_settings.currency_code = 'YER'
      AND v_settings.timezone = 'Asia/Aden'
      AND v_settings.language_code = 'ar'
      AND v_settings.direction = 'rtl'
      AND v_settings.date_locale = 'ar-YE';
  END;

  -- غير المدير (العضو والقائد) يُمنعون من تعديل app_settings
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member_a1, 'role', 'authenticated', 'email', '__sec_m_a1@basmat.local', 'aud', 'authenticated')::text, true);
  UPDATE public.app_settings SET currency_code = 'USD' WHERE id = 'default';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_ok := v_ok AND (v_count = 0);

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_leader_t1, 'role', 'authenticated', 'email', '__sec_leader1@basmat.local', 'aud', 'authenticated')::text, true);
  UPDATE public.app_settings SET team_leader_name = 'تعديل غير مصرح' WHERE id = 'default';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_ok := v_ok AND (v_count = 0);

  -- المدير يعدل الإعدادات بنجاح ويُسجل في التدقيق باسم التطبيق، وتُرفض المنطقة الزمنية غير الصالحة والعناوين الفارغة
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_id, 'role', 'authenticated', 'email', '__sec_admin@basmat.local', 'aud', 'authenticated')::text, true);
  UPDATE public.app_settings SET currency_name = 'ريال يمني محدث' WHERE id = 'default';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_ok := v_ok AND (v_count = 1);
  v_ok := v_ok AND EXISTS (
    SELECT 1 FROM public.admin_audit_logs
    WHERE target_table = 'app_settings'
      AND target_id = 'default'
      AND summary LIKE '%بصمة أثر%'
  );

  v_err_state := '';
  BEGIN
    UPDATE public.app_settings SET timezone = 'Invalid/Timezone' WHERE id = 'default';
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE;
  END;
  v_ok := v_ok AND (v_err_state = 'P0001');

  v_err_state := '';
  BEGIN
    INSERT INTO public.tasks (id, title, scope, category, points, created_by)
    VALUES ('__sec_task_blank', '   ', 'unified', 'sales', 10, v_admin_id);
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE;
  END;
  v_ok := v_ok AND (v_err_state = '23514');

  -- منع المدير من تخفيض صلاحية حسابه أو تعطيله بنفسه
  v_err_state := '';
  BEGIN
    UPDATE public.profiles SET role = 'member' WHERE id = v_admin_id;
  EXCEPTION WHEN OTHERS THEN
    v_err_state := SQLSTATE;
  END;
  v_ok := v_ok AND (v_err_state = 'P0001');

  v_total_tests := v_total_tests + 1;
  IF v_ok THEN
    v_passed_tests := v_passed_tests + 1;
    RAISE NOTICE '[PASS] H1 | الإعدادات العامة (اليمن / Asia/Aden / YER / بشير العامري) ومنع تعديلها لغير المدير';
  ELSE
    v_failed_tests := v_failed_tests + 1;
    v_fail_list := v_fail_list || E'\n- H1: خلل في إعدادات اليمن/الهوية أو قيود تعديل app_settings';
    RAISE WARNING '[FAIL] H1 | السبب: فشل التحقق من الإعدادات الافتراضية أو قيود الحماية عليها';
  END IF;

  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);

  RAISE NOTICE '==============================================================';
  RAISE NOTICE 'ملخص اختبارات الأمان: الإجمالي = % | ناجح (PASS) = % | فاشل (FAIL) = %',
    v_total_tests, v_passed_tests, v_failed_tests;
  RAISE NOTICE '==============================================================';

  IF v_failed_tests > 0 THEN
    RAISE EXCEPTION 'فشل % من الاختبارات الأمنية:%', v_failed_tests, v_fail_list;
  END IF;
END $$;

ROLLBACK;
