import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Award, CheckCircle2, Download, Plus, Save, Target, Upload } from 'lucide-react';
import {
  AchievementRecord,
  AchievementType,
  AppSettings,
  PersonalGoals,
  Team,
  UserProfile,
} from '../types/domain';
import { DEFAULT_APP_SETTINGS } from '../config/defaults';
import {
  BADGE_DEFINITIONS,
  CATEGORY_LABELS,
  UserMetricsSummary,
} from '../services/badges';
import { formatArabicDate, formatArabicTime } from '../utils/date';
import { BadgeArt } from './BadgeArt';
import {
  SafeBackupBundle,
  parseAndDecryptBackupFile,
  triggerJsonDownload,
} from '../services/backupAndMigration';

interface MemberDashboardProps {
  currentUser: UserProfile;
  userTeam: Team | undefined;
  appSettings?: AppSettings;
  metrics: UserMetricsSummary;
  achievements: AchievementRecord[];
  achievementTypes: AchievementType[];
  isCloudMode: boolean;
  onSaveGoals: (goals: PersonalGoals) => Promise<boolean | void> | boolean | void;
  onAddManualAchievement: (
    achievementTypeId: string,
    title: string,
    note: string,
    serverPoints: number
  ) => Promise<boolean | void> | boolean | void;
  onImportPersonalBackup?: (bundle: SafeBackupBundle) => Promise<{
    imported_completions: number;
    imported_achievements: number;
  }>;
  onExportPersonalBackup?: () => Promise<void> | void;
}

export const MemberDashboard: React.FC<MemberDashboardProps> = ({
  currentUser,
  userTeam,
  appSettings = DEFAULT_APP_SETTINGS,
  metrics,
  achievements,
  achievementTypes,
  isCloudMode,
  onSaveGoals,
  onAddManualAchievement,
  onImportPersonalBackup,
  onExportPersonalBackup,
}) => {
  const userTimeZone = currentUser.timezone || appSettings.timezone;
  const [goals, setGoals] = useState<PersonalGoals>(currentUser.personalGoals);
  const [goalsSavedMessage, setGoalsSavedMessage] = useState(false);

  useEffect(() => {
    setGoals(currentUser.personalGoals);
  }, [currentUser.personalGoals]);

  const [achTypeId, setAchTypeId] = useState(achievementTypes[0]?.id || 'atype_deal');
  const [achTitle, setAchTitle] = useState('');
  const [achNote, setAchNote] = useState('');
  const [achFilter, setAchFilter] = useState<'all' | 'task' | 'manual'>('all');
  const [achError, setAchError] = useState('');

  // Personal backup import state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importPassphrase, setImportPassphrase] = useState('');
  const [pendingEncryptedRaw, setPendingEncryptedRaw] = useState<string | null>(null);
  const [importStatus, setImportStatus] = useState('');

  const userAchievements = useMemo(() => {
    const mine = achievements.filter((a) => a.userId === currentUser.id);
    if (achFilter === 'all') return mine;
    if (achFilter === 'manual') {
      return mine.filter((a) => a.source === 'manual' || a.source === 'migrated_legacy');
    }
    return mine.filter((a) => a.source === achFilter);
  }, [achievements, currentUser.id, achFilter]);

  const earnedIds = useMemo(
    () => new Set(metrics.earnedBadges.map((b) => b.id)),
    [metrics.earnedBadges]
  );

  const selectedType =
    achievementTypes.find((t) => t.id === achTypeId) || achievementTypes[0];

  const handleGoalsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await onSaveGoals({
      dailyOutreach: Math.max(1, Number(goals.dailyOutreach) || 1),
      dailyFollowUps: Math.max(1, Number(goals.dailyFollowUps) || 1),
      weeklyPresentations: Math.max(1, Number(goals.weeklyPresentations) || 1),
      monthlyNewMembers: Math.max(1, Number(goals.monthlyNewMembers) || 1),
    });
    if (ok === false) return;
    setGoalsSavedMessage(true);
    setTimeout(() => setGoalsSavedMessage(false), 2500);
  };

  const handleAchievementSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAchError('');
    if (!achTitle.trim() || !selectedType) return;
    try {
      const ok = await onAddManualAchievement(
        selectedType.id,
        achTitle,
        achNote,
        selectedType.points
      );
      if (ok === false) return;
      setAchTitle('');
      setAchNote('');
    } catch (err) {
      setAchError(err instanceof Error ? err.message : 'تعذر توثيق الإنجاز.');
    }
  };

  const processBackupText = async (rawText: string, passphrase?: string) => {
    if (!onImportPersonalBackup) return;
    setImportStatus('');
    try {
      const bundle = await parseAndDecryptBackupFile(rawText, passphrase);
      const res = await onImportPersonalBackup(bundle);
      setPendingEncryptedRaw(null);
      setImportPassphrase('');
      setImportStatus(
        `تم استيراد ${res.imported_completions} إتمام مهمة و${res.imported_achievements} إنجاز خاص بك بنجاح.`
      );
    } catch (err) {
      if (err instanceof Error && err.message === 'ENCRYPTED_BACKUP_NEEDS_PASSPHRASE') {
        setPendingEncryptedRaw(rawText);
        setImportStatus('الملف مشفّر؛ أدخل كلمة مرور فك التشفير ثم أعد المحاولة.');
      } else {
        setImportStatus(err instanceof Error ? err.message : 'تعذر استيراد الملف.');
      }
    }
  };

  const handlePersonalFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    await processBackupText(text);
    e.target.value = '';
  };

  return (
    <div className="space-y-6">
      {/* Member Identity & KPI Strip */}
      <section className="bg-white border border-[#E2E8E5] rounded-2xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-[#EEF2F0]">
          <div>
            <h2 className="text-xl font-bold text-[#0D3B2E]">لوحة العضو الشخصية</h2>
            <p className="text-xs text-[#556B63] mt-1">
              {currentUser.name} · {userTeam ? userTeam.name : 'الإدارة العامة'} · بياناتك
              محفوظة بخصوصية تامة
            </p>
          </div>
          {currentUser.leadershipNominated && (
            <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#FBF8EE] border border-[#E7D5A7] text-xs font-semibold text-[#9E7826]">
              <Award className="w-4 h-4" />
              <span>مرشّح في مسار التأهيل القيادي</span>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-6 pt-5">
          <div>
            <p className="text-xs text-[#556B63]">إجمالي النقاط</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-[#0D3B2E] mt-1">
              {metrics.totalPoints}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#556B63]">الالتزام الأسبوعي</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-[#11241E] mt-1">
              {metrics.weeklyCompletionRate}%
            </p>
          </div>
          <div>
            <p className="text-xs text-[#556B63]">الالتزام الشهري</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-[#11241E] mt-1">
              {metrics.monthlyCompletionRate}%
            </p>
          </div>
          <div>
            <p className="text-xs text-[#556B63]">مؤشر الجاهزية للقيادة</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-[#9E7826] mt-1">
              {metrics.leadershipReadinessScore}%
            </p>
          </div>
        </div>
      </section>

      {/* Badges & Personal Goals */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Badges System */}
        <section className="lg:col-span-7 bg-white border border-[#E2E8E5] rounded-2xl p-6 space-y-5">
          <div className="flex items-center justify-between pb-4 border-b border-[#EEF2F0]">
            <div>
              <h3 className="text-lg font-bold text-[#0D3B2E]">الشارات التحفيزية</h3>
              <p className="text-xs text-[#556B63] mt-0.5">
                تُمنح الشارات تلقائياً عند استيفاء شروط الالتزام والنقاط والتطوير
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums font-semibold text-[#0D3B2E]">
              {metrics.earnedBadges.length} / {BADGE_DEFINITIONS.length}
            </span>
          </div>

          <div className="divide-y divide-[#EEF2F0]">
            {BADGE_DEFINITIONS.map((badge) => {
              const earned = earnedIds.has(badge.id);
              return (
                <div
                  key={badge.id}
                  className={`py-4 first:pt-1 last:pb-1 flex items-center gap-4 ${
                    earned ? '' : 'opacity-65'
                  }`}
                >
                  <BadgeArt tier={badge.tier} earned={earned} className="w-12 h-12 shrink-0" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-sm font-bold text-[#11241E]">{badge.title}</h4>
                      <span
                        className={`text-xs font-medium whitespace-nowrap shrink-0 ${
                          earned ? 'text-[#0D3B2E]' : 'text-[#6A7F77]'
                        }`}
                      >
                        {earned ? 'مكتسبة' : 'قيد السعي'}
                      </span>
                    </div>
                    <p className="text-xs text-[#556B63] mt-1">{badge.description}</p>
                    <p className="text-[11px] text-[#9E7826] mt-1 font-medium">
                      الشرط: {badge.criterionLabel}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Editable Personal Goals */}
        <section className="lg:col-span-5 bg-white border border-[#E2E8E5] rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between pb-4 border-b border-[#EEF2F0]">
            <div>
              <h3 className="text-lg font-bold text-[#0D3B2E]">أهدافي الشخصية</h3>
              <p className="text-xs text-[#556B63] mt-0.5">
                اضبط أهدافك اليومية والأسبوعية بما يناسب خطتك
              </p>
            </div>
            <Target className="w-5 h-5 text-[#C59B42]" />
          </div>

          <form onSubmit={(e) => void handleGoalsSubmit(e)} className="space-y-4">
            <div>
              <label
                htmlFor="goal-outreach"
                className="block text-xs font-medium text-[#11241E] mb-1"
              >
                هدف التواصلات اليومية (عملاء جدد)
              </label>
              <input
                id="goal-outreach"
                type="number"
                min={1}
                max={50}
                value={goals.dailyOutreach}
                onChange={(e) =>
                  setGoals({ ...goals, dailyOutreach: Number(e.target.value) })
                }
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
              />
            </div>

            <div>
              <label
                htmlFor="goal-followups"
                className="block text-xs font-medium text-[#11241E] mb-1"
              >
                هدف المتابعات اليومية
              </label>
              <input
                id="goal-followups"
                type="number"
                min={1}
                max={50}
                value={goals.dailyFollowUps}
                onChange={(e) =>
                  setGoals({ ...goals, dailyFollowUps: Number(e.target.value) })
                }
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
              />
            </div>

            <div>
              <label
                htmlFor="goal-presentations"
                className="block text-xs font-medium text-[#11241E] mb-1"
              >
                هدف العروض الأسبوعية
              </label>
              <input
                id="goal-presentations"
                type="number"
                min={1}
                max={30}
                value={goals.weeklyPresentations}
                onChange={(e) =>
                  setGoals({ ...goals, weeklyPresentations: Number(e.target.value) })
                }
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
              />
            </div>

            <div>
              <label
                htmlFor="goal-members"
                className="block text-xs font-medium text-[#11241E] mb-1"
              >
                هدف الأعضاء الجدد الشهري
              </label>
              <input
                id="goal-members"
                type="number"
                min={1}
                max={30}
                value={goals.monthlyNewMembers}
                onChange={(e) =>
                  setGoals({ ...goals, monthlyNewMembers: Number(e.target.value) })
                }
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
              />
            </div>

            <div className="flex items-center justify-between gap-3 pt-2">
              <button
                type="submit"
                className="px-4 py-2 bg-[#0D3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold rounded-lg transition-colors inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Save className="w-4 h-4" />
                <span>حفظ الأهداف</span>
              </button>
              {goalsSavedMessage && (
                <span className="text-xs font-medium text-[#0D3B2E] inline-flex items-center gap-1">
                  <CheckCircle2 className="w-4 h-4" />
                  تم التحديث
                </span>
              )}
            </div>
          </form>
        </section>
      </div>

      {/* Personal Achievements Log + Server-Authoritative Manual Entry */}
      <section className="bg-white border border-[#E2E8E5] rounded-2xl p-6 space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-[#EEF2F0]">
          <div>
            <h3 className="text-lg font-bold text-[#0D3B2E]">سجل الإنجازات الشخصي</h3>
            <p className="text-xs text-[#556B63] mt-0.5">
              توثيق زمني لكل مهمة أتممتها ولكل إنجاز ميداني معتمد (تُحتسب النقاط من
              قاعدة البيانات)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-[#F1F5F3] rounded-lg w-fit">
              <button
                type="button"
                onClick={() => setAchFilter('all')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  achFilter === 'all'
                    ? 'bg-white text-[#0D3B2E] border border-[#E2E8E5]'
                    : 'text-[#556B63]'
                }`}
              >
                الكل
              </button>
              <button
                type="button"
                onClick={() => setAchFilter('task')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  achFilter === 'task'
                    ? 'bg-white text-[#0D3B2E] border border-[#E2E8E5]'
                    : 'text-[#556B63]'
                }`}
              >
                من المهام
              </button>
              <button
                type="button"
                onClick={() => setAchFilter('manual')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  achFilter === 'manual'
                    ? 'bg-white text-[#0D3B2E] border border-[#E2E8E5]'
                    : 'text-[#556B63]'
                }`}
              >
                إنجازات ميدانية
              </button>
            </div>

            {onExportPersonalBackup && (
              <button
                type="button"
                onClick={() => void onExportPersonalBackup()}
                className="px-3 py-1.5 border border-[#D4DDD9] hover:border-[#0D3B2E] text-xs font-medium text-[#0D3B2E] rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تصدير سجلي</span>
              </button>
            )}

            {isCloudMode && onImportPersonalBackup && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={(e) => void handlePersonalFileChange(e)}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-3 py-1.5 border border-[#D4DDD9] hover:border-[#C59B42] text-xs font-medium text-[#0D3B2E] rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>استيراد سجلي السابق</span>
                </button>
              </>
            )}
          </div>
        </div>

        {importStatus && (
          <div className="p-3 rounded-lg bg-[#F7F9F8] border border-[#D4DDD9] text-xs text-[#0D3B2E] space-y-2">
            <p>{importStatus}</p>
            {pendingEncryptedRaw && (
              <div className="flex gap-2">
                <input
                  type="password"
                  dir="ltr"
                  value={importPassphrase}
                  onChange={(e) => setImportPassphrase(e.target.value)}
                  placeholder="كلمة مرور فك التشفير"
                  className="px-3 py-1.5 text-xs bg-white border border-[#D4DDD9] rounded-md text-left"
                />
                <button
                  type="button"
                  onClick={() => void processBackupText(pendingEncryptedRaw, importPassphrase)}
                  className="px-3 py-1.5 bg-[#0D3B2E] text-white text-xs rounded-md cursor-pointer"
                >
                  فك التشفير والاستيراد
                </button>
              </div>
            )}
          </div>
        )}

        {/* Add Manual Field Achievement (Server-controlled points via achievementTypes) */}
        <form
          onSubmit={(e) => void handleAchievementSubmit(e)}
          className="bg-[#F7F9F8] border border-[#E2E8E5] rounded-xl p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
        >
          <div className="md:col-span-3">
            <label
              htmlFor="ach-type"
              className="block text-xs font-medium text-[#11241E] mb-1"
            >
              نوع الإنجاز المعتمد
            </label>
            <select
              id="ach-type"
              value={achTypeId}
              onChange={(e) => setAchTypeId(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
            >
              {achievementTypes.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title} (+{t.points})
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-4">
            <label
              htmlFor="ach-title"
              className="block text-xs font-medium text-[#11241E] mb-1"
            >
              عنوان الإنجاز
            </label>
            <input
              id="ach-title"
              type="text"
              value={achTitle}
              onChange={(e) => setAchTitle(e.target.value)}
              placeholder="مثال: إغلاق طلبية لعميل جديد"
              className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
              required
            />
          </div>
          <div className="md:col-span-3">
            <label
              htmlFor="ach-note"
              className="block text-xs font-medium text-[#11241E] mb-1"
            >
              تفاصيل الأثر أو الملاحظة
            </label>
            <input
              id="ach-note"
              type="text"
              value={achNote}
              onChange={(e) => setAchNote(e.target.value)}
              placeholder="ملخص النتيجة..."
              className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
            />
          </div>
          <div className="md:col-span-2">
            <button
              type="submit"
              className="w-full py-2 px-3 bg-[#0D3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold rounded-lg transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>توثيق</span>
            </button>
          </div>
          {achError && (
            <p className="md:col-span-12 text-xs text-[#991B1B]">{achError}</p>
          )}
        </form>

        {/* Chronological List */}
        {userAchievements.length === 0 ? (
          <p className="text-sm text-[#556B63] text-center py-8">
            لا توجد إنجازات مسجلة ضمن هذا التصنيف حتى الآن.
          </p>
        ) : (
          <div className="divide-y divide-[#EEF2F0]">
            {userAchievements.slice(0, 30).map((item) => (
              <div
                key={item.id}
                className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div className="space-y-1 min-w-0">
                  <p className="text-sm font-semibold text-[#11241E]">{item.title}</p>
                  {item.note && (
                    <p className="text-xs text-[#556B63] leading-relaxed">{item.note}</p>
                  )}
                  <p className="text-[11px] text-[#6A7F77]">
                    {CATEGORY_LABELS[item.category]} ·{' '}
                    {formatArabicDate(item.dateKey, userTimeZone, appSettings.dateLocale)} ·{' '}
                    {formatArabicTime(item.createdAt, userTimeZone, appSettings.dateLocale)}
                  </p>
                </div>
                <span className="text-xs font-mono tabular-nums font-semibold text-[#9E7826] whitespace-nowrap shrink-0">
                  +{item.points} نقطة
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
