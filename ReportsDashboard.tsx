import React, { useMemo, useState } from 'react';
import { Download, Printer, Shield } from 'lucide-react';
import {
  AchievementRecord,
  AppSettings,
  TaskCategory,
  TaskCompletion,
  TaskItem,
  Team,
  UserProfile,
} from '../types/domain';
import { DEFAULT_APP_SETTINGS } from '../config/defaults';
import {
  CATEGORY_LABELS,
  ROLE_LABELS,
  isTaskApplicableForUserOnDate,
} from '../services/badges';
import { downloadCsvReport } from '../services/store';
import { formatShortArabicDate, getLastNDaysKeys, getTodayKey } from '../utils/date';

interface ReportsDashboardProps {
  currentUser: UserProfile;
  appSettings?: AppSettings;
  visibleUsers: UserProfile[];
  visibleTeams: Team[];
  tasks: TaskItem[];
  visibleCompletions: TaskCompletion[];
  visibleAchievements: AchievementRecord[];
}

export const ReportsDashboard: React.FC<ReportsDashboardProps> = ({
  currentUser,
  appSettings = DEFAULT_APP_SETTINGS,
  visibleUsers,
  visibleTeams,
  tasks,
  visibleCompletions,
  visibleAchievements,
}) => {
  const userTimeZone = currentUser.timezone || appSettings.timezone;
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly'>('weekly');

  const dateKeys = useMemo(() => {
    if (period === 'daily') return [getTodayKey(userTimeZone)];
    if (period === 'weekly') return getLastNDaysKeys(7, userTimeZone);
    return getLastNDaysKeys(30, userTimeZone);
  }, [period, userTimeZone]);

  const dateKeySet = useMemo(() => new Set(dateKeys), [dateKeys]);
  const taskMap = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const teamMap = useMemo(() => new Map(visibleTeams.map((t) => [t.id, t])), [visibleTeams]);

  const periodCompletions = useMemo(
    () => visibleCompletions.filter((c) => dateKeySet.has(c.dateKey)),
    [visibleCompletions, dateKeySet]
  );

  const periodManualAchievements = useMemo(
    () =>
      visibleAchievements.filter(
        (a) =>
          (a.source === 'manual' || a.source === 'migrated_legacy') &&
          dateKeySet.has(a.dateKey)
      ),
    [visibleAchievements, dateKeySet]
  );

  // Per-user period rows (strictly privacy-filtered via visibleUsers)
  const userRows = useMemo(() => {
    return visibleUsers.map((user) => {
      let expectedTasks = 0;
      let completedTasks = 0;
      for (const dk of dateKeys) {
        const dayTasks = tasks.filter((t) => isTaskApplicableForUserOnDate(t, user, dk));
        expectedTasks += dayTasks.length;
        const dayIds = new Set(dayTasks.map((t) => t.id));
        completedTasks += periodCompletions.filter(
          (c) => c.userId === user.id && c.dateKey === dk && dayIds.has(c.taskId)
        ).length;
      }

      const taskPoints = periodCompletions
        .filter((c) => c.userId === user.id)
        .reduce((s, c) => s + c.pointsEarned, 0);
      const manualPoints = periodManualAchievements
        .filter((a) => a.userId === user.id)
        .reduce((s, a) => s + a.points, 0);
      const rate =
        expectedTasks > 0
          ? Math.min(100, Math.round((completedTasks / expectedTasks) * 100))
          : 0;

      return {
        user,
        teamName: user.teamId ? teamMap.get(user.teamId)?.name || '—' : 'الإدارة العامة',
        expectedTasks,
        completedTasks,
        rate,
        totalPoints: taskPoints + manualPoints,
      };
    });
  }, [visibleUsers, dateKeys, tasks, periodCompletions, periodManualAchievements, teamMap]);

  // Day-by-day chart series
  const dailySeries = useMemo(() => {
    return dateKeys.map((dk) => {
      let expected = 0;
      let done = 0;
      for (const user of visibleUsers) {
        const dayTasks = tasks.filter((t) => isTaskApplicableForUserOnDate(t, user, dk));
        expected += dayTasks.length;
        const dayIds = new Set(dayTasks.map((t) => t.id));
        done += periodCompletions.filter(
          (c) => c.userId === user.id && c.dateKey === dk && dayIds.has(c.taskId)
        ).length;
      }
      const rate = expected > 0 ? Math.min(100, Math.round((done / expected) * 100)) : 0;
      return {
        dateKey: dk,
        label: formatShortArabicDate(dk, userTimeZone, appSettings.dateLocale),
        done,
        expected,
        rate,
      };
    });
  }, [dateKeys, visibleUsers, tasks, periodCompletions, userTimeZone, appSettings.dateLocale]);

  // Category distribution
  const categoryStats = useMemo(() => {
    const counts: Record<TaskCategory, number> = {
      sales: 0,
      followup: 0,
      training: 0,
      leadership: 0,
    };
    for (const c of periodCompletions) {
      const cat = taskMap.get(c.taskId)?.category;
      if (cat) counts[cat]++;
    }
    const maxCount = Math.max(1, ...Object.values(counts));
    return (Object.keys(counts) as TaskCategory[]).map((cat) => ({
      category: cat,
      label: CATEGORY_LABELS[cat],
      count: counts[cat],
      percentOfMax: Math.round((counts[cat] / maxCount) * 100),
    }));
  }, [periodCompletions, taskMap]);

  const aggregateSummary = useMemo(() => {
    const totalPoints = userRows.reduce((s, r) => s + r.totalPoints, 0);
    const totalDone = userRows.reduce((s, r) => s + r.completedTasks, 0);
    const avgRate =
      userRows.length > 0
        ? Math.round(userRows.reduce((s, r) => s + r.rate, 0) / userRows.length)
        : 0;
    return { totalPoints, totalDone, avgRate };
  }, [userRows]);

  const periodTitle =
    period === 'daily'
      ? 'التقرير اليومي'
      : period === 'weekly'
      ? 'التقرير الأسبوعي (آخر 7 أيام)'
      : 'التقرير الشهري (آخر 30 يوماً)';

  const privacyScopeText =
    currentUser.role === 'admin'
      ? 'يعرض التقرير بيانات جميع المجموعات والأعضاء.'
      : currentUser.role === 'leader'
      ? 'يعرض التقرير بيانات مجموعتك فقط التزاماً بالخصوصية.'
      : 'يعرض التقرير بياناتك الشخصية فقط التزاماً بالخصوصية.';

  const handleExportCsv = () => {
    const headers = [
      'الاسم',
      'الدور',
      'المجموعة',
      'المهام المنجزة',
      'المتوقعة',
      'نسبة الإنجاز %',
      'النقاط',
      'الفريق المرجعي',
      'قائد الفريق',
      'الدولة',
      'العملة المعتمدة',
      'المنطقة الزمنية',
    ];
    const rows = userRows.map((r) => [
      r.user.name,
      ROLE_LABELS[r.user.role],
      r.teamName,
      r.completedTasks,
      r.expectedTasks,
      r.rate,
      r.totalPoints,
      appSettings.teamName,
      appSettings.teamLeaderName,
      appSettings.countryName,
      appSettings.currencyCode,
      userTimeZone,
    ]);
    downloadCsvReport(`basmat-athar-${period}-${getTodayKey(userTimeZone)}.csv`, headers, rows);
  };

  return (
    <div className="space-y-6">
      {/* Header & Period Switcher */}
      <section className="bg-white border border-[#E2E8E5] rounded-2xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-[#EEF2F0]">
          <div>
            <h2 className="text-xl font-bold text-[#0D3B2E]">{periodTitle}</h2>
            <p className="text-xs text-[#556B63] mt-1 inline-flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5 text-[#0D3B2E]" />
              <span>{privacyScopeText}</span>
            </p>
            <p className="text-[11px] text-[#9E7826] mt-1 font-medium">
              {appSettings.appName} · {appSettings.teamName} (بقيادة {appSettings.teamLeaderName}) ·{' '}
              {appSettings.countryName} · {appSettings.currencyName} ({appSettings.currencyCode}) ·{' '}
              {userTimeZone}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 no-print">
            <div className="flex items-center gap-1 p-1 bg-[#F1F5F3] rounded-lg">
              {(
                [
                  ['daily', 'يومي'],
                  ['weekly', 'أسبوعي'],
                  ['monthly', 'شهري'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setPeriod(key)}
                  className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    period === key
                      ? 'bg-white text-[#0D3B2E] border border-[#E2E8E5]'
                      : 'text-[#556B63] hover:text-[#0D3B2E]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleExportCsv}
              className="px-3.5 py-2 border border-[#D4DDD9] hover:border-[#0D3B2E] text-[#0D3B2E] text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              <span>تصدير CSV</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="px-3.5 py-2 bg-[#0D3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-4 h-4" />
              <span>طباعة</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-6 pt-5">
          <div>
            <p className="text-xs text-[#556B63]">متوسط نسبة الإنجاز</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-[#0D3B2E] mt-1">
              {aggregateSummary.avgRate}%
            </p>
          </div>
          <div>
            <p className="text-xs text-[#556B63]">إجمالي المهام المنجزة</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-[#11241E] mt-1">
              {aggregateSummary.totalDone}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#556B63]">النقاط المكتسبة في الفترة</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-[#9E7826] mt-1">
              {aggregateSummary.totalPoints}
            </p>
          </div>
        </div>
      </section>

      {/* Visual Breakdown: Daily Trend + Category Balance */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-7 bg-white border border-[#E2E8E5] rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-[#0D3B2E]">منحنى الالتزام عبر الأيام</h3>
            <span className="text-xs font-mono tabular-nums text-[#556B63]">
              {dateKeys.length} {dateKeys.length === 1 ? 'يوم' : 'أيام'}
            </span>
          </div>

          <div className="h-52 flex items-end gap-1.5 pt-6 border-b border-[#E2E8E5] pb-2 overflow-x-auto">
            {dailySeries.map((day) => (
              <div
                key={day.dateKey}
                className="flex-1 min-w-[18px] flex flex-col items-center justify-end h-full gap-1.5 group"
                title={`${day.label}: ${day.rate}% (${day.done}/${day.expected})`}
              >
                <span className="text-[10px] font-mono tabular-nums text-[#556B63] opacity-80">
                  {period === 'monthly' && dailySeries.length > 14 ? '' : `${day.rate}%`}
                </span>
                <div className="w-full max-w-[28px] h-36 bg-[#F1F5F3] rounded-t-md flex items-end overflow-hidden">
                  <div
                    className="w-full bg-[#0D3B2E] group-hover:bg-[#C59B42] transition-colors rounded-t-md"
                    style={{ height: `${Math.max(4, day.rate)}%` }}
                  />
                </div>
                <span className="text-[10px] text-[#6A7F77] whitespace-nowrap">
                  {period === 'monthly' ? day.dateKey.slice(8) : day.label}
                </span>
              </div>
            ))}
          </div>
        </section>

        <section className="lg:col-span-5 bg-white border border-[#E2E8E5] rounded-2xl p-6 space-y-4">
          <h3 className="text-base font-bold text-[#0D3B2E]">توزيع الإنجاز حسب المجال</h3>
          <div className="space-y-4 pt-1">
            {categoryStats.map((item) => (
              <div key={item.category} className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[#11241E]">{item.label}</span>
                  <span className="font-mono tabular-nums text-[#556B63]">
                    {item.count} مهمة
                  </span>
                </div>
                <div className="w-full h-2 bg-[#EEF2F0] rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#C59B42] rounded-full transition-all"
                    style={{ width: `${item.percentOfMax}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Detailed Report Table */}
      <section className="bg-white border border-[#E2E8E5] rounded-2xl p-6">
        <h3 className="text-base font-bold text-[#0D3B2E] mb-4">تفاصيل الأداء</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-right border-collapse">
            <thead>
              <tr className="border-b border-[#E2E8E5] text-xs text-[#556B63]">
                <th className="py-3 font-medium">الاسم</th>
                <th className="py-3 font-medium">الدور</th>
                <th className="py-3 font-medium">المجموعة</th>
                <th className="py-3 font-medium">المنجز / المتوقع</th>
                <th className="py-3 font-medium">نسبة الإنجاز</th>
                <th className="py-3 font-medium text-left">النقاط المكتسبة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF2F0] text-xs">
              {userRows.map((row) => (
                <tr key={row.user.id} className="hover:bg-[#F7F9F8]">
                  <td className="py-3 font-semibold text-sm text-[#11241E]">
                    {row.user.name}
                  </td>
                  <td className="py-3 text-[#556B63]">{ROLE_LABELS[row.user.role]}</td>
                  <td className="py-3 text-[#556B63]">{row.teamName}</td>
                  <td className="py-3 font-mono tabular-nums">
                    {row.completedTasks} / {row.expectedTasks}
                  </td>
                  <td className="py-3 font-mono tabular-nums font-semibold text-[#0D3B2E]">
                    {row.rate}%
                  </td>
                  <td className="py-3 text-left font-mono tabular-nums font-semibold text-[#9E7826]">
                    +{row.totalPoints}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
