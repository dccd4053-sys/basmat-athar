import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FolderPlus,
  Globe,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Send,
  ShieldCheck,
  Trash2,
  Upload,
  UserPlus,
} from 'lucide-react';
import {
  AppDatabase,
  AppSettings,
  ApprovalStatus,
  NotificationType,
  TaskCategory,
  TaskScope,
  UserRole,
} from '../types/domain';
import { DEFAULT_APP_SETTINGS, REGIONAL_PRESETS } from '../config/defaults';
import {
  CATEGORY_LABELS,
  ROLE_LABELS,
  computeUserMetrics,
} from '../services/badges';
import { formatArabicTime, formatShortArabicDate, getTodayKey } from '../utils/date';
import { downloadCsvReport, exportDatabaseJson } from '../services/store';
import {
  SafeBackupBundle,
  buildSafeBackupBundle,
  encryptBackupBundle,
  parseAndDecryptBackupFile,
  triggerJsonDownload,
} from '../services/backupAndMigration';

interface AdminDashboardProps {
  db: AppDatabase;
  appSettings?: AppSettings;
  currentUserId: string;
  isCloudMode: boolean;
  onUpdateSettings?: (settings: AppSettings) => Promise<{ ok: boolean; error?: string }>;
  onCreateTask: (payload: {
    title: string;
    description: string;
    scope: TaskScope;
    targetTeamId?: string | null;
    targetUserId?: string | null;
    category: TaskCategory;
    points: number;
    scheduledDate?: string | null;
    isRecurringDaily: boolean;
  }) => Promise<boolean | void> | boolean | void;
  onToggleTaskActive: (taskId: string) => Promise<boolean | void> | boolean | void;
  onDeleteTask: (taskId: string) => Promise<boolean | void> | boolean | void;
  onCreateLocalUser?: (payload: {
    name: string;
    email: string;
    password: string;
    role: UserRole;
    teamId: string | null;
    phone?: string;
  }) => Promise<void>;
  onUpdateUser: (
    userId: string,
    updates: {
      role?: UserRole;
      teamId?: string | null;
      active?: boolean;
      approvalStatus?: ApprovalStatus;
    }
  ) => Promise<boolean | void> | boolean | void;
  onCreateTeam: (name: string, description: string, leaderId: string) => Promise<boolean | void> | boolean | void;
  onSendNotification: (payload: {
    title: string;
    message: string;
    type: NotificationType;
    targetScope: 'all' | 'team' | 'user';
    targetTeamId?: string | null;
    targetUserId?: string | null;
  }) => Promise<boolean | void> | boolean | void;
  onRestoreBackup?: (bundle: SafeBackupBundle) => Promise<{
    teams: number;
    tasks: number;
    completions: number;
    achievements: number;
    staged_snapshots: number;
  }>;
  onResetDemoData?: () => Promise<void>;
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  db,
  appSettings = DEFAULT_APP_SETTINGS,
  currentUserId,
  isCloudMode,
  onUpdateSettings,
  onCreateTask,
  onToggleTaskActive,
  onDeleteTask,
  onCreateLocalUser,
  onUpdateUser,
  onCreateTeam,
  onSendNotification,
  onRestoreBackup,
  onResetDemoData,
}) => {
  const [tab, setTab] = useState<'tasks' | 'users' | 'teams' | 'broadcast' | 'settings'>('tasks');

  // Task form
  const [taskScope, setTaskScope] = useState<TaskScope>('unified');
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDesc, setTaskDesc] = useState('');
  const [taskCategory, setTaskCategory] = useState<TaskCategory>('sales');
  const [taskPoints, setTaskPoints] = useState(20);
  const [taskTeamId, setTaskTeamId] = useState(db.teams[0]?.id || '');
  const [taskUserId, setTaskUserId] = useState('');
  const [taskRecurring, setTaskRecurring] = useState(true);

  // Local user form (when !isCloudMode)
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPass, setNewUserPass] = useState('');
  const [newUserRole, setNewUserRole] = useState<UserRole>('member');
  const [newUserTeamId, setNewUserTeamId] = useState(db.teams[0]?.id || '');
  const [userMsg, setUserMsg] = useState('');

  // Pending approvals draft team/role per userId
  const [approvalDrafts, setApprovalDrafts] = useState<
    Record<string, { role: UserRole; teamId: string }>
  >({});

  // Team form
  const [teamName, setTeamName] = useState('');
  const [teamDesc, setTeamDesc] = useState('');
  const [teamLeaderId, setTeamLeaderId] = useState('');

  // Broadcast & Backup forms
  const [bScope, setBScope] = useState<'all' | 'team' | 'user'>('all');
  const [bTeamId, setBTeamId] = useState(db.teams[0]?.id || '');
  const [bUserId, setBUserId] = useState('');
  const [bTitle, setBTitle] = useState('');
  const [bMsg, setBMsg] = useState('');
  const [bFeedback, setBFeedback] = useState('');

  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [restorePassphrase, setRestorePassphrase] = useState('');
  const [pendingRestoreRaw, setPendingRestoreRaw] = useState<string | null>(null);
  const [restoreFeedback, setRestoreFeedback] = useState('');
  const restoreInputRef = useRef<HTMLInputElement | null>(null);

  // Settings & Identity form state
  const [settingsDraft, setSettingsDraft] = useState<AppSettings>(appSettings);
  const [settingsFeedback, setSettingsFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);

  useEffect(() => {
    setSettingsDraft(appSettings);
  }, [appSettings]);

  useEffect(() => {
    const firstTeamId = db.teams[0]?.id || '';
    if (!firstTeamId) return;
    if (!taskTeamId) setTaskTeamId(firstTeamId);
    if (!newUserTeamId) setNewUserTeamId(firstTeamId);
    if (!bTeamId) setBTeamId(firstTeamId);
  }, [db.teams, taskTeamId, newUserTeamId, bTeamId]);

  const teamMap = useMemo(() => new Map(db.teams.map((t) => [t.id, t])), [db.teams]);
  const userMap = useMemo(() => new Map(db.users.map((u) => [u.id, u])), [db.users]);

  const pendingUsers = useMemo(
    () => db.users.filter((u) => u.approvalStatus === 'pending'),
    [db.users]
  );

  const systemStats = useMemo(() => {
    const activeMembers = db.users.filter((u) => u.active).length;
    const unifiedTasks = db.tasks.filter((t) => t.scope === 'unified' && t.active).length;
    const totalPoints = db.completions.reduce((s, c) => s + c.pointsEarned, 0);
    return {
      teams: db.teams.length,
      users: activeMembers,
      unifiedTasks,
      totalPoints,
    };
  }, [db]);

  const handleTaskSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskTitle.trim()) return;
    if (taskScope === 'team' && !taskTeamId) return;
    if (taskScope === 'member' && !taskUserId) return;
    const ok = await onCreateTask({
      title: taskTitle,
      description: taskDesc || 'مهمة صادرة من إدارة النظام.',
      scope: taskScope,
      targetTeamId: taskScope === 'team' ? taskTeamId : null,
      targetUserId: taskScope === 'member' ? taskUserId : null,
      category: taskCategory,
      points: taskPoints,
      scheduledDate:
        taskScope === 'unified' && taskRecurring ? null : getTodayKey(appSettings.timezone),
      isRecurringDaily: taskScope === 'unified' ? taskRecurring : false,
    });
    if (ok === false) return;
    setTaskTitle('');
    setTaskDesc('');
  };

  const handleAddLocalUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCreateLocalUser || !newUserName.trim() || !newUserEmail.trim()) return;
    if (newUserPass.trim().length < 8) {
      setUserMsg('كلمة المرور يجب ألا تقل عن 8 أحرف.');
      return;
    }
    const duplicate = db.users.some(
      (u) => u.email.toLowerCase() === newUserEmail.trim().toLowerCase()
    );
    if (duplicate) {
      setUserMsg('البريد الإلكتروني مستخدم مسبقاً.');
      return;
    }
    await onCreateLocalUser({
      name: newUserName,
      email: newUserEmail,
      password: newUserPass,
      role: newUserRole,
      teamId: newUserRole === 'admin' ? null : newUserTeamId || null,
    });
    setNewUserName('');
    setNewUserEmail('');
    setNewUserPass('');
    setUserMsg('تمت إضافة الحساب بنجاح.');
    setTimeout(() => setUserMsg(''), 2500);
  };

  const handleApproveUser = async (user: AppDatabase['users'][number]) => {
    const draft = approvalDrafts[user.id] || {
      role: 'member' as UserRole,
      teamId: user.requestedTeamId || db.teams[0]?.id || '',
    };
    await onUpdateUser(user.id, {
      role: draft.role,
      teamId: draft.role === 'admin' ? null : draft.teamId || null,
      approvalStatus: 'approved',
      active: true,
    });
  };

  const handleAddTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!teamName.trim()) return;
    const ok = await onCreateTeam(teamName, teamDesc, teamLeaderId);
    if (ok === false) return;
    setTeamName('');
    setTeamDesc('');
    setTeamLeaderId('');
  };

  const handleBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bTitle.trim() || !bMsg.trim()) return;
    if (bScope === 'team' && !bTeamId) return;
    if (bScope === 'user' && !bUserId) return;
    const ok = await onSendNotification({
      title: bTitle,
      message: bMsg,
      type: 'directive',
      targetScope: bScope,
      targetTeamId: bScope === 'team' ? bTeamId : null,
      targetUserId: bScope === 'user' ? bUserId : null,
    });
    if (ok === false) return;
    setBTitle('');
    setBMsg('');
    setBFeedback('تم إرسال الإشعار بنجاح.');
    setTimeout(() => setBFeedback(''), 2500);
  };

  const handleExportSafeBackup = async (encrypted: boolean) => {
    setRestoreFeedback('');
    const bundle = await buildSafeBackupBundle(db);
    if (!encrypted) {
      if (isCloudMode) {
        triggerJsonDownload(bundle, 'basmat-athar-cloud-backup');
      } else {
        exportDatabaseJson(db);
      }
      setRestoreFeedback('تم تصدير النسخة الاحتياطية الآمنة بنجاح (خالية من كلمات المرور).');
      return;
    }

    try {
      const envelope = await encryptBackupBundle(bundle, backupPassphrase);
      triggerJsonDownload(envelope, 'basmat-athar-encrypted-backup');
      setBackupPassphrase('');
      setRestoreFeedback('تم تشفير وتنزيل النسخة الاحتياطية بنجاح (AES-GCM 256).');
    } catch (err) {
      setRestoreFeedback(err instanceof Error ? err.message : 'تعذر تشفير النسخة.');
    }
  };

  const processRestoreText = async (rawText: string, passphrase?: string) => {
    if (!onRestoreBackup) return;
    setRestoreFeedback('');
    try {
      const bundle = await parseAndDecryptBackupFile(rawText, passphrase);
      const summary = await onRestoreBackup(bundle);
      setPendingRestoreRaw(null);
      setRestorePassphrase('');
      setRestoreFeedback(
        `تمت الاستعادة الذرية بنجاح: ${summary.teams} مجموعات، ${summary.tasks} مهام، ${summary.completions} إتمامات، ${summary.achievements} إنجازات، و${summary.staged_snapshots} سجلات مرحّلة للأعضاء بانتظار تسجيلهم.`
      );
    } catch (err) {
      if (err instanceof Error && err.message === 'ENCRYPTED_BACKUP_NEEDS_PASSPHRASE') {
        setPendingRestoreRaw(rawText);
        setRestoreFeedback('الملف مشفّر؛ أدخل كلمة مرور فك التشفير للاستعادة.');
      } else {
        setRestoreFeedback(err instanceof Error ? err.message : 'فشل استعادة النسخة الاحتياطية.');
      }
    }
  };

  const handleRestoreFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    await processRestoreText(text);
    e.target.value = '';
  };

  const handleExportAuditCsv = () => {
    const logs = db.auditLogs || [];
    const headers = ['الرقم', 'التاريخ', 'المنفذ', 'نوع الإجراء', 'الجدول', 'الملخص'];
    const rows = logs.map((l) => [
      l.id,
      l.createdAt,
      l.actorName,
      l.actionType,
      l.targetTable,
      l.summary,
    ]);
    downloadCsvReport(
      `basmat-athar-audit-${getTodayKey(appSettings.timezone)}.csv`,
      headers,
      rows
    );
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onUpdateSettings) return;
    setSettingsFeedback(null);
    setSavingSettings(true);
    try {
      const res = await onUpdateSettings(settingsDraft);
      if (res.ok) {
        setSettingsFeedback({
          type: 'success',
          message:
            'تم حفظ الهوية والإعدادات الإقليمية بنجاح دون أي تعديل على نقاط الأعضاء أو سجلاتهم.',
        });
      } else {
        setSettingsFeedback({
          type: 'error',
          message: res.error || 'تعذر حفظ الإعدادات.',
        });
      }
    } finally {
      setSavingSettings(false);
    }
  };

  const handleApplyRegionalPreset = (countryCode: string) => {
    const preset = REGIONAL_PRESETS.find((p) => p.countryCode === countryCode);
    if (!preset) return;
    setSettingsDraft((prev) => ({
      ...prev,
      countryName: preset.countryName,
      countryCode: preset.countryCode,
      currencyName: preset.currencyName,
      currencyCode: preset.currencyCode,
      timezone: preset.timezone,
      dateLocale: preset.dateLocale,
    }));
  };

  return (
    <div className="space-y-6">
      {/* Admin Summary Header */}
      <section className="bg-white border border-[#E2E8E5] rounded-2xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-[#EEF2F0]">
          <div>
            <h2 className="text-xl font-bold text-[#0D3B2E]">لوحة مدير النظام</h2>
            <p className="text-xs text-[#556B63] mt-1">
              إدارة شاملة للمهام اليومية الموحدة، المهام الخاصة، الاعتمادات، القادة، وسجل
              التدقيق
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-[#F1F5F3] rounded-lg overflow-x-auto">
            {(
              [
                ['tasks', 'المهام الموحدة والخاصة'],
                [
                  'users',
                  pendingUsers.length > 0
                    ? `الأعضاء والاعتماد (${pendingUsers.length})`
                    : 'الأعضاء والقادة',
                ],
                ['teams', 'المجموعات'],
                ['broadcast', 'التوجيهات والتدقيق والنسخ'],
                ['settings', 'الإعدادات والهوية'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  tab === key
                    ? 'bg-white text-[#0D3B2E] border border-[#E2E8E5]'
                    : 'text-[#556B63] hover:text-[#0D3B2E]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-6 pt-5">
          <div>
            <p className="text-xs text-[#556B63]">المجموعات النشطة</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-[#0D3B2E] mt-1">
              {systemStats.teams}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#556B63]">الأعضاء والقادة النشطون</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-[#11241E] mt-1">
              {systemStats.users}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#556B63]">المهام اليومية الموحدة</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-[#11241E] mt-1">
              {systemStats.unifiedTasks}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#556B63]">إجمالي نقاط المهام</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-[#9E7826] mt-1">
              {systemStats.totalPoints}
            </p>
          </div>
        </div>
      </section>

      {/* Tab 1: Unified & Targeted Tasks */}
      {tab === 'tasks' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section className="lg:col-span-5 bg-white border border-[#E2E8E5] rounded-2xl p-6 space-y-4">
            <h3 className="text-base font-bold text-[#0D3B2E] pb-3 border-b border-[#EEF2F0]">
              إنشاء مهمة جديدة (موحدة أو خاصة)
            </h3>
            <form onSubmit={(e) => void handleTaskSubmit(e)} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-[#11241E] mb-1">
                  نوع ونطاق المهمة
                </label>
                <select
                  value={taskScope}
                  onChange={(e) => {
                    const val = e.target.value as TaskScope;
                    setTaskScope(val);
                    setTaskRecurring(val === 'unified');
                  }}
                  className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
                >
                  <option value="unified">مهمة يومية موحدة لجميع الأعضاء</option>
                  <option value="team">مهمة خاصة لمجموعة محددة</option>
                  <option value="member">مهمة خاصة لعضو معيّن</option>
                </select>
              </div>

              {taskScope === 'team' && (
                <div>
                  <label className="block text-xs font-medium text-[#11241E] mb-1">
                    المجموعة المستهدفة
                  </label>
                  <select
                    value={taskTeamId}
                    onChange={(e) => setTaskTeamId(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
                  >
                    {db.teams.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {taskScope === 'member' && (
                <div>
                  <label className="block text-xs font-medium text-[#11241E] mb-1">
                    العضو المستهدف
                  </label>
                  <select
                    value={taskUserId}
                    onChange={(e) => setTaskUserId(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
                  >
                    <option value="">-- اختر عضواً --</option>
                    {db.users
                      .filter((u) => u.role !== 'admin' && u.active)
                      .map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name} ({ROLE_LABELS[u.role]})
                        </option>
                      ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#11241E] mb-1">
                  عنوان المهمة
                </label>
                <input
                  type="text"
                  value={taskTitle}
                  onChange={(e) => setTaskTitle(e.target.value)}
                  placeholder="مثال: مشاركة قصة نجاح منتج مع 3 مهتمين"
                  className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#11241E] mb-1">
                  الوصف
                </label>
                <textarea
                  rows={2}
                  value={taskDesc}
                  onChange={(e) => setTaskDesc(e.target.value)}
                  placeholder="إرشادات التنفيذ للعضو..."
                  className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#11241E] mb-1">
                    التصنيف
                  </label>
                  <select
                    value={taskCategory}
                    onChange={(e) => setTaskCategory(e.target.value as TaskCategory)}
                    className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
                  >
                    <option value="sales">البيع والتواصل</option>
                    <option value="followup">المتابعة وبناء الثقة</option>
                    <option value="training">التطوير المهاري</option>
                    <option value="leadership">القيادة والعمل الجماعي</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#11241E] mb-1">
                    النقاط
                  </label>
                  <input
                    type="number"
                    min={5}
                    max={200}
                    value={taskPoints}
                    onChange={(e) => setTaskPoints(Number(e.target.value))}
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
                  />
                </div>
              </div>

              <button
                type="submit"
                className="w-full py-2.5 px-4 bg-[#0D3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold rounded-lg transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>اعتماد وإضافة المهمة</span>
              </button>
            </form>
          </section>

          <section className="lg:col-span-7 bg-white border border-[#E2E8E5] rounded-2xl p-6 space-y-4">
            <h3 className="text-base font-bold text-[#0D3B2E] pb-3 border-b border-[#EEF2F0]">
              قائمة المهام المعتمدة ({db.tasks.length})
            </h3>
            <div className="divide-y divide-[#EEF2F0]">
              {db.tasks.map((task) => {
                const targetText =
                  task.scope === 'unified'
                    ? 'موحدة للجميع'
                    : task.scope === 'team'
                    ? `مجموعة: ${teamMap.get(task.targetTeamId || '')?.name || 'غير محدد'}`
                    : `عضو: ${userMap.get(task.targetUserId || '')?.name || 'غير محدد'}`;

                return (
                  <div
                    key={task.id}
                    className={`py-3.5 flex items-start justify-between gap-4 ${
                      task.active ? '' : 'opacity-55'
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <p className="text-sm font-semibold text-[#11241E]">{task.title}</p>
                      <p className="text-xs text-[#556B63]">{task.description}</p>
                      <p className="text-[11px] text-[#6A7F77]">
                        <span className="text-[#9E7826] font-medium">{targetText}</span> ·{' '}
                        {CATEGORY_LABELS[task.category]} · +{task.points} نقطة
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void onToggleTaskActive(task.id)}
                        className="px-2.5 py-1 text-xs border border-[#D4DDD9] hover:border-[#0D3B2E] rounded-md text-[#11241E] cursor-pointer"
                      >
                        {task.active ? 'تعطيل' : 'تفعيل'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteTask(task.id)}
                        aria-label={`حذف ${task.title}`}
                        className="p-1.5 text-[#991B1B] hover:bg-[#FEF2F2] rounded-md cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* Tab 2: Pending Approvals & Users Management */}
      {tab === 'users' && (
        <div className="space-y-6">
          {/* Self-Registered Pending Approvals Queue */}
          {pendingUsers.length > 0 && (
            <section className="bg-[#FBF8EE] border border-[#E7D5A7] rounded-2xl p-6 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-[#E7D5A7]">
                <div>
                  <h3 className="text-base font-bold text-[#0D3B2E]">
                    طلبات اعتماد الأعضاء الجدد ({pendingUsers.length})
                  </h3>
                  <p className="text-xs text-[#556B63]">
                    حسابات مسجلة ذاتياً بانتظار تعيين المجموعة والدور والاعتماد
                  </p>
                </div>
              </div>

              <div className="divide-y divide-[#E7D5A7]">
                {pendingUsers.map((pu) => {
                  const draft = approvalDrafts[pu.id] || {
                    role: 'member' as UserRole,
                    teamId: pu.requestedTeamId || db.teams[0]?.id || '',
                  };
                  return (
                    <div
                      key={pu.id}
                      className="py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                    >
                      <div>
                        <p className="text-sm font-bold text-[#11241E]">{pu.name}</p>
                        <p className="text-xs text-[#556B63] font-mono" dir="ltr">
                          {pu.email}
                        </p>
                        {pu.requestedTeamId && (
                          <p className="text-[11px] text-[#9E7826] mt-0.5">
                            المجموعة المطلوبة:{' '}
                            {teamMap.get(pu.requestedTeamId)?.name || pu.requestedTeamId}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={draft.role}
                          onChange={(e) => {
                            const nextRole = e.target.value as UserRole;
                            setApprovalDrafts((prev) => ({
                              ...prev,
                              [pu.id]: {
                                role: nextRole,
                                teamId: nextRole === 'admin' ? '' : draft.teamId,
                              },
                            }));
                          }}
                          aria-label={`اختيار دور ${pu.name}`}
                          className="px-2.5 py-1.5 text-xs bg-white border border-[#D4DDD9] rounded-md"
                        >
                          <option value="member">عضو</option>
                          <option value="leader">قائد فريق</option>
                          <option value="admin">مدير النظام</option>
                        </select>

                        <select
                          value={draft.teamId}
                          disabled={draft.role === 'admin'}
                          onChange={(e) =>
                            setApprovalDrafts((prev) => ({
                              ...prev,
                              [pu.id]: { ...draft, teamId: e.target.value },
                            }))
                          }
                          aria-label={`اختيار مجموعة ${pu.name}`}
                          className="px-2.5 py-1.5 text-xs bg-white border border-[#D4DDD9] rounded-md disabled:opacity-50"
                        >
                          <option value="">بدون مجموعة</option>
                          {db.teams.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name}
                            </option>
                          ))}
                        </select>

                        <button
                          type="button"
                          onClick={() => void handleApproveUser(pu)}
                          className="px-3.5 py-1.5 bg-[#0D3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold rounded-md inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>اعتماد وتفعيل</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {isCloudMode ? (
            <section className="bg-white border border-[#E2E8E5] rounded-2xl p-5 text-xs text-[#556B63]">
              يسجّل الأعضاء الجدد حساباتهم ذاتياً من شاشة التسجيل بكلمات مرور خاصة بهم، ثم
              تظهر طلباتهم أعلاه للمراجعة والربط بالمجموعات دون الحاجة لإنشاء كلمات مرور
              بالنيابة عنهم.
            </section>
          ) : (
            <section className="bg-white border border-[#E2E8E5] rounded-2xl p-6 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-[#EEF2F0]">
                <h3 className="text-base font-bold text-[#0D3B2E] inline-flex items-center gap-2">
                  <UserPlus className="w-4 h-4" />
                  <span>إضافة عضو أو قائد جديد (الوضع المحلي)</span>
                </h3>
                {userMsg && (
                  <span className="text-xs text-[#0D3B2E] font-medium">{userMsg}</span>
                )}
              </div>
              <form
                onSubmit={(e) => void handleAddLocalUser(e)}
                className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end"
              >
                <div>
                  <label className="block text-xs font-medium text-[#11241E] mb-1">
                    الاسم
                  </label>
                  <input
                    type="text"
                    value={newUserName}
                    onChange={(e) => setNewUserName(e.target.value)}
                    placeholder="الاسم الكامل"
                    className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#11241E] mb-1">
                    البريد الإلكتروني
                  </label>
                  <input
                    type="email"
                    dir="ltr"
                    value={newUserEmail}
                    onChange={(e) => setNewUserEmail(e.target.value)}
                    placeholder="user@domain.ye"
                    className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg text-left"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#11241E] mb-1">
                    كلمة المرور المبدئية
                  </label>
                  <input
                    type="password"
                    dir="ltr"
                    minLength={8}
                    required
                    placeholder="8 أحرف على الأقل"
                    value={newUserPass}
                    onChange={(e) => setNewUserPass(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-[#D4DDD9] rounded-lg text-left"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#11241E] mb-1">
                    الدور
                  </label>
                  <select
                    value={newUserRole}
                    onChange={(e) => setNewUserRole(e.target.value as UserRole)}
                    className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg"
                  >
                    <option value="member">عضو</option>
                    <option value="leader">قائد فريق</option>
                    <option value="admin">مدير النظام</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#11241E] mb-1">
                    المجموعة
                  </label>
                  <select
                    value={newUserTeamId}
                    onChange={(e) => setNewUserTeamId(e.target.value)}
                    disabled={newUserRole === 'admin'}
                    className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg disabled:opacity-50"
                  >
                    {db.teams.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="submit"
                  className="py-2 px-4 bg-[#0D3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  إضافة الحساب
                </button>
              </form>
            </section>
          )}

          <section className="bg-white border border-[#E2E8E5] rounded-2xl p-6">
            <h3 className="text-base font-bold text-[#0D3B2E] mb-4">
              جميع الأعضاء والقادة ({db.users.length})
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="border-b border-[#E2E8E5] text-xs text-[#556B63]">
                    <th className="py-3 font-medium">الاسم والبريد</th>
                    <th className="py-3 font-medium">الدور</th>
                    <th className="py-3 font-medium">المجموعة</th>
                    <th className="py-3 font-medium">النقاط</th>
                    <th className="py-3 font-medium">الجاهزية القيادية</th>
                    <th className="py-3 font-medium text-left">الحالة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF2F0] text-xs">
                  {db.users.map((u) => {
                    const m = computeUserMetrics(
                      u,
                      db.tasks,
                      db.completions,
                      db.achievements
                    );
                    const isSelf = u.id === currentUserId;
                    return (
                      <tr key={u.id} className="hover:bg-[#F7F9F8]">
                        <td className="py-3">
                          <div className="font-semibold text-sm text-[#11241E]">{u.name}</div>
                          <div className="text-[#6A7F77] font-mono" dir="ltr">
                            {u.email}
                          </div>
                        </td>
                        <td className="py-3">
                          <select
                            value={u.role}
                            disabled={isSelf}
                            onChange={(e) => {
                              const nextRole = e.target.value as UserRole;
                              void onUpdateUser(u.id, {
                                role: nextRole,
                                ...(nextRole === 'admin' ? { teamId: null } : {}),
                              });
                            }}
                            aria-label={`تعديل دور ${u.name}`}
                            className="px-2.5 py-1.5 bg-white border border-[#D4DDD9] rounded-md disabled:opacity-60"
                          >
                            <option value="member">عضو</option>
                            <option value="leader">قائد فريق</option>
                            <option value="admin">مدير النظام</option>
                          </select>
                        </td>
                        <td className="py-3">
                          <select
                            value={u.teamId || ''}
                            disabled={u.role === 'admin'}
                            onChange={(e) =>
                              void onUpdateUser(u.id, { teamId: e.target.value || null })
                            }
                            aria-label={`تعديل مجموعة ${u.name}`}
                            className="px-2.5 py-1.5 bg-white border border-[#D4DDD9] rounded-md disabled:opacity-50"
                          >
                            <option value="">بدون مجموعة</option>
                            {db.teams.map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-3 font-mono tabular-nums font-semibold text-[#9E7826]">
                          {m.totalPoints}
                        </td>
                        <td className="py-3 font-mono tabular-nums">
                          {m.leadershipReadinessScore}%
                        </td>
                        <td className="py-3 text-left">
                          <button
                            type="button"
                            disabled={isSelf}
                            onClick={() =>
                              void onUpdateUser(u.id, {
                                active: !u.active,
                                approvalStatus: !u.active ? 'approved' : 'suspended',
                              })
                            }
                            className={`px-3 py-1 rounded-md border text-xs font-medium cursor-pointer disabled:opacity-50 ${
                              u.active
                                ? 'border-[#D4DDD9] text-[#0D3B2E]'
                                : 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
                            }`}
                          >
                            {u.active ? 'نشط' : u.approvalStatus === 'pending' ? 'معلّق' : 'موقوف'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* Tab 3: Teams */}
      {tab === 'teams' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section className="lg:col-span-5 bg-white border border-[#E2E8E5] rounded-2xl p-6 space-y-4">
            <h3 className="text-base font-bold text-[#0D3B2E] inline-flex items-center gap-2 pb-3 border-b border-[#EEF2F0] w-full">
              <FolderPlus className="w-4 h-4" />
              <span>إنشاء مجموعة جديدة</span>
            </h3>
            <form onSubmit={(e) => void handleAddTeam(e)} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-[#11241E] mb-1">
                  اسم المجموعة
                </label>
                <input
                  type="text"
                  value={teamName}
                  onChange={(e) => setTeamName(e.target.value)}
                  placeholder="مثال: مجموعة التميّز"
                  className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#11241E] mb-1">
                  الوصف والمنطقة
                </label>
                <input
                  type="text"
                  value={teamDesc}
                  onChange={(e) => setTeamDesc(e.target.value)}
                  placeholder="مثال: فريق المنطقة الشرقية"
                  className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#11241E] mb-1">
                  تعيين قائد المجموعة (اختياري)
                </label>
                <select
                  value={teamLeaderId}
                  onChange={(e) => setTeamLeaderId(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg"
                >
                  <option value="">-- اختر قائداً أو عضواً لترقيته --</option>
                  {db.users
                    .filter((u) => u.role !== 'admin' && u.active)
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({ROLE_LABELS[u.role]})
                      </option>
                    ))}
                </select>
              </div>
              <button
                type="submit"
                className="w-full py-2.5 px-4 bg-[#0D3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold rounded-lg cursor-pointer"
              >
                إنشاء المجموعة
              </button>
            </form>
          </section>

          <section className="lg:col-span-7 bg-white border border-[#E2E8E5] rounded-2xl p-6 space-y-4">
            <h3 className="text-base font-bold text-[#0D3B2E] pb-3 border-b border-[#EEF2F0]">
              المجموعات الحالية ({db.teams.length})
            </h3>
            <div className="divide-y divide-[#EEF2F0]">
              {db.teams.map((team) => {
                const members = db.users.filter((u) => u.teamId === team.id);
                const leader =
                  userMap.get(team.leaderId) ||
                  members.find((u) => u.role === 'leader');
                return (
                  <div key={team.id} className="py-4 first:pt-1 last:pb-1 space-y-1">
                    <div className="flex items-center justify-between">
                      <h4 className="text-sm font-bold text-[#11241E]">{team.name}</h4>
                      <span className="text-xs font-mono tabular-nums text-[#0D3B2E] font-semibold">
                        {members.length} أعضاء
                      </span>
                    </div>
                    <p className="text-xs text-[#556B63]">{team.description}</p>
                    <p className="text-[11px] text-[#9E7826] font-medium">
                      القائد المسؤول: {leader ? leader.name : 'غير معيّن'}
                    </p>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* Tab 4: Broadcast, Encrypted Backup/Restore & Immutable Audit Log */}
      {tab === 'broadcast' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <section className="lg:col-span-6 bg-white border border-[#E2E8E5] rounded-2xl p-6 space-y-4">
              <h3 className="text-base font-bold text-[#0D3B2E] pb-3 border-b border-[#EEF2F0] inline-flex items-center gap-2 w-full">
                <Send className="w-4 h-4 text-[#C59B42]" />
                <span>إرسال توجيه أو إشعار عام / موجّه</span>
              </h3>
              <form onSubmit={(e) => void handleBroadcast(e)} className="space-y-3.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#11241E] mb-1">
                      نطاق الإرسال
                    </label>
                    <select
                      value={bScope}
                      onChange={(e) => setBScope(e.target.value as 'all' | 'team' | 'user')}
                      className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg"
                    >
                      <option value="all">جميع الأعضاء والقادة</option>
                      <option value="team">مجموعة محددة</option>
                      <option value="user">عضو محدد</option>
                    </select>
                  </div>
                  {bScope === 'team' && (
                    <div>
                      <label className="block text-xs font-medium text-[#11241E] mb-1">
                        المجموعة
                      </label>
                      <select
                        value={bTeamId}
                        onChange={(e) => setBTeamId(e.target.value)}
                        className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg"
                      >
                        {db.teams.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  {bScope === 'user' && (
                    <div>
                      <label className="block text-xs font-medium text-[#11241E] mb-1">
                        المستخدم
                      </label>
                      <select
                        value={bUserId}
                        onChange={(e) => setBUserId(e.target.value)}
                        required
                        className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg"
                      >
                        <option value="">-- اختر مستخدماً --</option>
                        {db.users.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#11241E] mb-1">
                    العنوان
                  </label>
                  <input
                    type="text"
                    value={bTitle}
                    onChange={(e) => setBTitle(e.target.value)}
                    placeholder="توجيه إداري أو إعلان تحفيزي"
                    className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#11241E] mb-1">
                    محتوى الرسالة
                  </label>
                  <textarea
                    rows={3}
                    value={bMsg}
                    onChange={(e) => setBMsg(e.target.value)}
                    placeholder="اكتب التوجيه الذي سيظهر مباشرة في لوحة الإشعارات..."
                    className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg"
                    required
                  />
                </div>

                <div className="flex items-center justify-between">
                  <button
                    type="submit"
                    className="px-5 py-2.5 bg-[#0D3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold rounded-lg cursor-pointer"
                  >
                    إرسال الإشعار
                  </button>
                  {bFeedback && <span className="text-xs text-[#0D3B2E]">{bFeedback}</span>}
                </div>
              </form>
            </section>

            {/* Encrypted Backup & Atomic Restore */}
            <section className="lg:col-span-6 bg-white border border-[#E2E8E5] rounded-2xl p-6 space-y-4">
              <h3 className="text-base font-bold text-[#0D3B2E] pb-3 border-b border-[#EEF2F0] inline-flex items-center gap-2 w-full">
                <Lock className="w-4 h-4 text-[#0D3B2E]" />
                <span>النسخ الاحتياطي المشفر والاستعادة والترحيل</span>
              </h3>
              <p className="text-xs text-[#556B63] leading-relaxed">
                النسخ الاحتياطية خالية تماماً من كلمات المرور. يمكنك تصدير نسخة مشفرة بـ
                AES-GCM 256 أو استعادة ملف نسخة احتياطية كاملة داخل معاملة واحدة دون تكرار.
              </p>

              <div className="space-y-3 pt-1">
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="password"
                    dir="ltr"
                    value={backupPassphrase}
                    onChange={(e) => setBackupPassphrase(e.target.value)}
                    placeholder="كلمة مرور التشفير (6 أحرف+ للتصدير المشفر)"
                    className="flex-1 px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg text-left"
                  />
                  <button
                    type="button"
                    onClick={() => void handleExportSafeBackup(true)}
                    className="px-4 py-2 bg-[#0D3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>تصدير مشفر</span>
                  </button>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleExportSafeBackup(false)}
                    className="flex-1 py-2 px-3 border border-[#D4DDD9] hover:border-[#0D3B2E] text-[#0D3B2E] text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>تصدير JSON عادي</span>
                  </button>

                  {isCloudMode && onRestoreBackup && (
                    <>
                      <input
                        ref={restoreInputRef}
                        type="file"
                        accept="application/json,.json"
                        className="hidden"
                        onChange={(e) => void handleRestoreFileChange(e)}
                      />
                      <button
                        type="button"
                        onClick={() => restoreInputRef.current?.click()}
                        className="flex-1 py-2 px-3 bg-[#C59B42] hover:bg-[#D8B460] text-[#07221A] text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Upload className="w-4 h-4" />
                        <span>استعادة / ترحيل نسخة (JSON)</span>
                      </button>
                    </>
                  )}
                </div>

                <a
                  href="/Basmat_Athar_SQL_Files.zip"
                  download="Basmat_Athar_SQL_Files.zip"
                  className="w-full py-2.5 px-3 border border-[#0D3B2E]/25 bg-[#F4F8F6] hover:bg-[#EBF2EE] hover:border-[#0D3B2E] text-[#0D3B2E] text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>تنزيل حزمة ملفات SQL والربط (Basmat_Athar_SQL_Files.zip)</span>
                </a>
                <a
                  href="/Basmat_Athar_Full_App.zip"
                  download="Basmat_Athar_Full_App.zip"
                  className="w-full py-2.5 px-3 border border-[#C59B42]/50 bg-[#FBF8EE] hover:bg-[#F5EED6] hover:border-[#C59B42] text-[#0D3B2E] text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>تنزيل المشروع الأصلي كاملاً (Basmat_Athar_Full_App.zip)</span>
                </a>

                {pendingRestoreRaw && (
                  <div className="p-3 rounded-lg bg-[#FBF8EE] border border-[#E7D5A7] flex gap-2">
                    <input
                      type="password"
                      dir="ltr"
                      value={restorePassphrase}
                      onChange={(e) => setRestorePassphrase(e.target.value)}
                      placeholder="أدخل كلمة مرور فك التشفير"
                      className="flex-1 px-3 py-1.5 text-xs bg-white border border-[#D4DDD9] rounded-md text-left"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        void processRestoreText(pendingRestoreRaw, restorePassphrase)
                      }
                      className="px-3 py-1.5 bg-[#0D3B2E] text-white text-xs font-semibold rounded-md cursor-pointer"
                    >
                      فك التشفير والاستعادة
                    </button>
                  </div>
                )}

                {restoreFeedback && (
                  <p className="text-xs text-[#0D3B2E] bg-[#F3F8F6] border border-[#D4DDD9] rounded-lg p-3">
                    {restoreFeedback}
                  </p>
                )}

                {!isCloudMode && onResetDemoData && (
                  <button
                    type="button"
                    onClick={() => void onResetDemoData()}
                    className="w-full py-2 px-4 border border-[#D4DDD9] hover:border-[#991B1B] text-[#991B1B] text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>إعادة ضبط البيانات للوضع التأسيسي</span>
                  </button>
                )}
              </div>
            </section>
          </div>

          {/* Read-Only Immutable Audit Log */}
          <section className="bg-white border border-[#E2E8E5] rounded-2xl p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#EEF2F0]">
              <div>
                <h3 className="text-base font-bold text-[#0D3B2E] inline-flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#0D3B2E]" />
                  <span>سجل التدقيق الإداري (محمي للقراءة فقط)</span>
                </h3>
                <p className="text-xs text-[#556B63] mt-0.5">
                  توثيق تلقائي غير قابل للتعديل أو الحذف لكافة التغييرات الإدارية في النظام
                </p>
              </div>
              <button
                type="button"
                onClick={handleExportAuditCsv}
                className="px-3 py-1.5 border border-[#D4DDD9] hover:border-[#0D3B2E] text-xs font-semibold text-[#0D3B2E] rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تصدير السجل (CSV)</span>
              </button>
            </div>

            {!db.auditLogs || db.auditLogs.length === 0 ? (
              <p className="text-xs text-[#556B63] py-6 text-center">
                {isCloudMode
                  ? 'لا توجد سجلات تدقيق مسجلة بعد.'
                  : 'يتفعل سجل التدقيق المحمي على مستوى قاعدة البيانات عند ربط Supabase.'}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-right border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#E2E8E5] text-[#556B63]">
                      <th className="py-2.5 font-medium">التاريخ والوقت</th>
                      <th className="py-2.5 font-medium">المنفذ</th>
                      <th className="py-2.5 font-medium">الجدول / الإجراء</th>
                      <th className="py-2.5 font-medium">التفاصيل</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF2F0]">
                    {db.auditLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-[#F7F9F8]">
                        <td className="py-2.5 font-mono tabular-nums text-[#556B63] whitespace-nowrap">
                          {formatShortArabicDate(
                            log.createdAt,
                            appSettings.timezone,
                            appSettings.dateLocale
                          )}{' '}
                          ·{' '}
                          {formatArabicTime(
                            log.createdAt,
                            appSettings.timezone,
                            appSettings.dateLocale
                          )}
                        </td>
                        <td className="py-2.5 font-semibold text-[#11241E]">
                          {log.actorName}
                        </td>
                        <td className="py-2.5 font-mono text-[#9E7826]">
                          {log.actionType}
                        </td>
                        <td className="py-2.5 text-[#3D524A]">{log.summary}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* Tab 5: Official Identity & Regional Settings */}
      {tab === 'settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section className="lg:col-span-7 bg-white border border-[#E2E8E5] rounded-2xl p-6 space-y-5">
            <div className="pb-3 border-b border-[#EEF2F0]">
              <h3 className="text-base font-bold text-[#0D3B2E] inline-flex items-center gap-2">
                <Globe className="w-4 h-4 text-[#C59B42]" />
                <span>الهوية الرسمية والإعدادات الإقليمية</span>
              </h3>
              <p className="text-xs text-[#556B63] mt-1">
                اضبط اسم التطبيق، الفريق الرئيسي، القائد المعتمد، الدولة، العملة، والمنطقة
                الزمنية المعتمدة للتقارير واليوميات.
              </p>
            </div>

            <form onSubmit={(e) => void handleSaveSettings(e)} className="space-y-4">
              <div>
                <label
                  htmlFor="setting-app-name"
                  className="block text-xs font-medium text-[#11241E] mb-1"
                >
                  اسم التطبيق الرسمي
                </label>
                <input
                  id="setting-app-name"
                  type="text"
                  value={settingsDraft.appName}
                  onChange={(e) =>
                    setSettingsDraft((prev) => ({ ...prev, appName: e.target.value }))
                  }
                  className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
                  required
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="setting-team-name"
                    className="block text-xs font-medium text-[#11241E] mb-1"
                  >
                    اسم الفريق الرئيسي
                  </label>
                  <input
                    id="setting-team-name"
                    type="text"
                    value={settingsDraft.teamName}
                    onChange={(e) =>
                      setSettingsDraft((prev) => ({ ...prev, teamName: e.target.value }))
                    }
                    className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
                    required
                  />
                </div>
                <div>
                  <label
                    htmlFor="setting-leader-name"
                    className="block text-xs font-medium text-[#11241E] mb-1"
                  >
                    اسم قائد الفريق المعتمد
                  </label>
                  <input
                    id="setting-leader-name"
                    type="text"
                    value={settingsDraft.teamLeaderName}
                    onChange={(e) =>
                      setSettingsDraft((prev) => ({
                        ...prev,
                        teamLeaderName: e.target.value,
                      }))
                    }
                    className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
                    required
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="setting-regional-preset"
                  className="block text-xs font-medium text-[#11241E] mb-1"
                >
                  قالب سريع للدولة والعملة والمنطقة الزمنية
                </label>
                <select
                  id="setting-regional-preset"
                  value={
                    REGIONAL_PRESETS.some((p) => p.countryCode === settingsDraft.countryCode)
                      ? settingsDraft.countryCode
                      : ''
                  }
                  onChange={(e) => {
                    if (e.target.value) handleApplyRegionalPreset(e.target.value);
                  }}
                  className="w-full px-3 py-2 text-xs bg-[#F7F9F8] border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
                >
                  <option value="">-- اختياري: اختر إعداداً جاهزاً للتعبئة --</option>
                  {REGIONAL_PRESETS.map((preset) => (
                    <option key={preset.countryCode} value={preset.countryCode}>
                      {preset.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="setting-country-name"
                    className="block text-xs font-medium text-[#11241E] mb-1"
                  >
                    الدولة
                  </label>
                  <input
                    id="setting-country-name"
                    type="text"
                    value={settingsDraft.countryName}
                    onChange={(e) =>
                      setSettingsDraft((prev) => ({ ...prev, countryName: e.target.value }))
                    }
                    className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
                    required
                  />
                </div>
                <div>
                  <label
                    htmlFor="setting-country-code"
                    className="block text-xs font-medium text-[#11241E] mb-1"
                  >
                    رمز الدولة (ISO)
                  </label>
                  <input
                    id="setting-country-code"
                    type="text"
                    dir="ltr"
                    maxLength={2}
                    value={settingsDraft.countryCode}
                    onChange={(e) =>
                      setSettingsDraft((prev) => ({
                        ...prev,
                        countryCode: e.target.value.toUpperCase(),
                      }))
                    }
                    placeholder="YE"
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-[#D4DDD9] rounded-lg text-left focus:outline-none focus:border-[#0D3B2E]"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="setting-currency-name"
                    className="block text-xs font-medium text-[#11241E] mb-1"
                  >
                    اسم العملة
                  </label>
                  <input
                    id="setting-currency-name"
                    type="text"
                    value={settingsDraft.currencyName}
                    onChange={(e) =>
                      setSettingsDraft((prev) => ({ ...prev, currencyName: e.target.value }))
                    }
                    className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
                    required
                  />
                </div>
                <div>
                  <label
                    htmlFor="setting-currency-code"
                    className="block text-xs font-medium text-[#11241E] mb-1"
                  >
                    رمز العملة
                  </label>
                  <input
                    id="setting-currency-code"
                    type="text"
                    dir="ltr"
                    maxLength={10}
                    value={settingsDraft.currencyCode}
                    onChange={(e) =>
                      setSettingsDraft((prev) => ({
                        ...prev,
                        currencyCode: e.target.value.toUpperCase(),
                      }))
                    }
                    placeholder="YER"
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-[#D4DDD9] rounded-lg text-left focus:outline-none focus:border-[#0D3B2E]"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="setting-timezone"
                    className="block text-xs font-medium text-[#11241E] mb-1"
                  >
                    المنطقة الزمنية (IANA)
                  </label>
                  <input
                    id="setting-timezone"
                    type="text"
                    dir="ltr"
                    value={settingsDraft.timezone}
                    onChange={(e) =>
                      setSettingsDraft((prev) => ({ ...prev, timezone: e.target.value }))
                    }
                    placeholder="Asia/Aden"
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-[#D4DDD9] rounded-lg text-left focus:outline-none focus:border-[#0D3B2E]"
                    required
                  />
                </div>
                <div>
                  <label
                    htmlFor="setting-date-locale"
                    className="block text-xs font-medium text-[#11241E] mb-1"
                  >
                    تنسيق التاريخ (Locale)
                  </label>
                  <input
                    id="setting-date-locale"
                    type="text"
                    dir="ltr"
                    value={settingsDraft.dateLocale}
                    onChange={(e) =>
                      setSettingsDraft((prev) => ({ ...prev, dateLocale: e.target.value }))
                    }
                    placeholder="ar-YE"
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-[#D4DDD9] rounded-lg text-left focus:outline-none focus:border-[#0D3B2E]"
                    required
                  />
                </div>
              </div>

              <div className="p-3 rounded-xl bg-[#FBF8EE] border border-[#E7D5A7] text-xs text-[#73551A] leading-relaxed">
                ملاحظة مرجعية: تعديل العملة أو الإعدادات الإقليمية يحدّث التسمية وطريقة
                عرض التواريخ والمنطقة الزمنية فقط، ولا يغيّر أو يحوّل أي أرقام نقاط أو
                إنجازات محفوظة تاريخياً.
              </div>

              {settingsFeedback && (
                <div
                  role={settingsFeedback.type === 'error' ? 'alert' : 'status'}
                  className={`p-3 rounded-lg text-xs border ${
                    settingsFeedback.type === 'error'
                      ? 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
                      : 'bg-[#F3F8F6] border-[#B9C7C1] text-[#0D3B2E]'
                  }`}
                >
                  {settingsFeedback.message}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="submit"
                  disabled={savingSettings || !onUpdateSettings}
                  className="px-5 py-2.5 bg-[#0D3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold rounded-lg inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <Save className="w-4 h-4" />
                  <span>{savingSettings ? 'جارٍ الحفظ...' : 'حفظ الإعدادات'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSettingsDraft({ ...DEFAULT_APP_SETTINGS });
                    setSettingsFeedback(null);
                  }}
                  className="px-4 py-2.5 border border-[#D4DDD9] hover:border-[#0D3B2E] text-xs font-semibold text-[#11241E] rounded-lg cursor-pointer"
                >
                  إرجاع مسودة اليمن الافتراضية
                </button>
              </div>
            </form>
          </section>

          <section className="lg:col-span-5 bg-white border border-[#E2E8E5] rounded-2xl p-6 space-y-4">
            <h3 className="text-base font-bold text-[#0D3B2E] pb-3 border-b border-[#EEF2F0]">
              بطاقة الهوية المطبّقة حالياً
            </h3>
            <dl className="space-y-3 text-xs">
              <div className="flex items-center justify-between gap-4 py-1.5 border-b border-[#F1F5F3]">
                <dt className="text-[#556B63]">اسم التطبيق</dt>
                <dd className="font-semibold text-[#11241E]">{appSettings.appName}</dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-1.5 border-b border-[#F1F5F3]">
                <dt className="text-[#556B63]">الفريق المرجعي</dt>
                <dd className="font-semibold text-[#11241E]">{appSettings.teamName}</dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-1.5 border-b border-[#F1F5F3]">
                <dt className="text-[#556B63]">قائد الفريق</dt>
                <dd className="font-semibold text-[#9E7826]">{appSettings.teamLeaderName}</dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-1.5 border-b border-[#F1F5F3]">
                <dt className="text-[#556B63]">الدولة</dt>
                <dd className="font-semibold text-[#11241E]">
                  {appSettings.countryName} ({appSettings.countryCode})
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-1.5 border-b border-[#F1F5F3]">
                <dt className="text-[#556B63]">العملة المعتمدة</dt>
                <dd className="font-semibold text-[#11241E]">
                  {appSettings.currencyName} ({appSettings.currencyCode})
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-1.5 border-b border-[#F1F5F3]">
                <dt className="text-[#556B63]">المنطقة الزمنية</dt>
                <dd className="font-mono text-[#0D3B2E]" dir="ltr">
                  {appSettings.timezone}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-1.5">
                <dt className="text-[#556B63]">تنسيق التاريخ</dt>
                <dd className="font-mono text-[#0D3B2E]" dir="ltr">
                  {appSettings.dateLocale} ({appSettings.direction.toUpperCase()})
                </dd>
              </div>
            </dl>
          </section>
        </div>
      )}
    </div>
  );
};
