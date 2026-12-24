import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronLeft,
  Compass,
  Flame,
  Sparkles,
  Target,
  Bell,
} from 'lucide-react';
import {
  AppSection,
  AppSettings,
  NotificationItem,
  TaskCompletion,
  TaskItem,
  Team,
  UserProfile,
} from '../types/domain';
import {
  CATEGORY_LABELS,
  UserMetricsSummary,
  isTaskApplicableForUserOnDate,
} from '../services/badges';
import {
  formatArabicDate,
  formatArabicTime,
  getGreetingByHour,
  getTodayKey,
} from '../utils/date';

interface HomeDashboardProps {
  currentUser: UserProfile;
  userTeam: Team | undefined;
  appSettings: AppSettings;
  metrics: UserMetricsSummary;
  visibleTasks: TaskItem[];
  userCompletions: TaskCompletion[];
  notifications: NotificationItem[];
  onToggleTask: (task: TaskItem, note: string) => Promise<void> | void;
  onNavigate: (section: AppSection) => void;
  onMarkNotificationRead: (notificationId: string) => void;
}

export const HomeDashboard: React.FC<HomeDashboardProps> = ({
  currentUser,
  userTeam,
  appSettings,
  metrics,
  visibleTasks,
  userCompletions,
  notifications,
  onToggleTask,
  onNavigate,
  onMarkNotificationRead,
}) => {
  const userTimeZone = currentUser.timezone || appSettings.timezone;
  const today = getTodayKey(userTimeZone);
  const [filter, setFilter] = useState<'all' | 'unified' | 'targeted'>('all');
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [expandedTaskNote, setExpandedTaskNote] = useState<string | null>(null);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);

  const todayTasks = useMemo(() => {
    return visibleTasks.filter((t) => isTaskApplicableForUserOnDate(t, currentUser, today));
  }, [visibleTasks, currentUser, today]);

  const filteredTasks = useMemo(() => {
    if (filter === 'unified') return todayTasks.filter((t) => t.scope === 'unified');
    if (filter === 'targeted') return todayTasks.filter((t) => t.scope !== 'unified');
    return todayTasks;
  }, [todayTasks, filter]);

  const completionMap = useMemo(() => {
    const map = new Map<string, TaskCompletion>();
    userCompletions
      .filter((c) => c.dateKey === today)
      .forEach((c) => map.set(c.taskId, c));
    return map;
  }, [userCompletions, today]);

  const recentNotifications = useMemo(() => notifications.slice(0, 3), [notifications]);
  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.readBy.includes(currentUser.id)).length,
    [notifications, currentUser.id]
  );

  const handleTaskAction = async (task: TaskItem, isDone: boolean) => {
    if (busyTaskId === task.id) return;
    setBusyTaskId(task.id);
    try {
      if (isDone) {
        await onToggleTask(task, '');
        return;
      }
      const note = noteDrafts[task.id] || '';
      await onToggleTask(task, note);
      setExpandedTaskNote(null);
    } finally {
      setBusyTaskId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Welcome & Daily Progress Focal Hero */}
      <section className="bg-[#0D3B2E] text-white rounded-2xl p-6 sm:p-8 border border-[#14533F] grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
        <div className="lg:col-span-7 space-y-3">
          <p className="text-xs font-medium text-[#D8B460]">
            {formatArabicDate(today, userTimeZone, appSettings.dateLocale)} ·{' '}
            {userTeam ? userTeam.name : appSettings.teamName} · بقيادة{' '}
            {appSettings.teamLeaderName}
          </p>
          <h2 className="text-2xl sm:text-3xl font-bold text-white leading-snug">
            {getGreetingByHour(userTimeZone)}، {currentUser.name}
          </h2>
          <p className="text-sm text-[#D7E4DF] leading-relaxed max-w-xl">
            كل يوم خطوة.. وكل خطوة تصنع أثراً. أنجز مهامك الموحدة والخاصة اليوم لتعزيز
            نقاطك ورفع جاهزيتك القيادية.
          </p>

          <div className="pt-2 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('member')}
              className="px-4 py-2 bg-[#C59B42] hover:bg-[#D8B460] text-[#07221A] text-sm font-semibold rounded-lg transition-colors inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <span>لوحتي وسجل الإنجازات</span>
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="px-4 py-2 bg-white/10 hover:bg-white/15 text-white text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              التقارير الدورية
            </button>
          </div>
        </div>

        {/* Daily Completion Readout */}
        <div className="lg:col-span-5 bg-[#07221A]/65 border border-white/15 rounded-xl p-5 space-y-4">
          <div className="flex items-baseline justify-between gap-4">
            <div>
              <p className="text-xs text-[#C7D7D1]">نسبة الإنجاز اليومي</p>
              <p className="text-4xl font-bold font-mono tabular-nums text-[#D8B460] mt-1">
                {metrics.todayCompletionRate}%
              </p>
            </div>
            <div className="text-left">
              <p className="text-xs text-[#C7D7D1]">المهام المنجزة</p>
              <p className="text-lg font-semibold font-mono tabular-nums text-white mt-1">
                {metrics.todayCompletedCount} / {metrics.todayTasksCount}
              </p>
            </div>
          </div>

          <div
            className="w-full h-2.5 bg-white/10 rounded-full overflow-hidden"
            role="progressbar"
            aria-valuenow={metrics.todayCompletionRate}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div
              className="h-full bg-[#C59B42] rounded-full transition-all duration-300"
              style={{ width: `${metrics.todayCompletionRate}%` }}
            />
          </div>

          <div className="grid grid-cols-3 gap-3 pt-2 border-t border-white/10 text-xs">
            <div>
              <span className="text-[#C7D7D1] block">نقاط اليوم</span>
              <span className="font-mono tabular-nums text-sm font-semibold text-white">
                +{metrics.todayPoints}
              </span>
            </div>
            <div>
              <span className="text-[#C7D7D1] block">إجمالي النقاط</span>
              <span className="font-mono tabular-nums text-sm font-semibold text-white">
                {metrics.totalPoints}
              </span>
            </div>
            <div>
              <span className="text-[#C7D7D1] block">سلسلة الالتزام</span>
              <span className="font-mono tabular-nums text-sm font-semibold text-[#D8B460]">
                {metrics.streakDays} أيام
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Main Content Split: Today's Tasks + Directives/Goals */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Today's Tasks List */}
        <section className="lg:col-span-8 bg-white border border-[#E2E8E5] rounded-2xl p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-[#E2E8E5]">
            <div>
              <h3 className="text-lg font-bold text-[#0D3B2E]">مهام اليوم</h3>
              <p className="text-xs text-[#556B63] mt-0.5">
                المهام اليومية الموحدة والمهام الخاصة الموجهة لك أو لمجموعتك
              </p>
            </div>

            <div className="flex items-center gap-1 p-1 bg-[#F1F5F3] rounded-lg w-fit">
              <button
                type="button"
                onClick={() => setFilter('all')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  filter === 'all'
                    ? 'bg-white text-[#0D3B2E] border border-[#E2E8E5]'
                    : 'text-[#556B63] hover:text-[#0D3B2E]'
                }`}
              >
                الكل ({todayTasks.length})
              </button>
              <button
                type="button"
                onClick={() => setFilter('unified')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  filter === 'unified'
                    ? 'bg-white text-[#0D3B2E] border border-[#E2E8E5]'
                    : 'text-[#556B63] hover:text-[#0D3B2E]'
                }`}
              >
                الموحدة
              </button>
              <button
                type="button"
                onClick={() => setFilter('targeted')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  filter === 'targeted'
                    ? 'bg-white text-[#0D3B2E] border border-[#E2E8E5]'
                    : 'text-[#556B63] hover:text-[#0D3B2E]'
                }`}
              >
                الخاصة
              </button>
            </div>
          </div>

          {filteredTasks.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <p className="text-sm font-medium text-[#11241E]">
                لا توجد مهام ضمن هذا التصنيف لليوم.
              </p>
              <p className="text-xs text-[#556B63]">
                يمكنك عرض كافة المهام أو تسجيل إنجاز ميداني مباشر في لوحتك الشخصية.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#EEF2F0]">
              {filteredTasks.map((task) => {
                const completion = completionMap.get(task.id);
                const isDone = Boolean(completion);
                const scopeLabel =
                  task.scope === 'unified'
                    ? 'مهمة يومية موحدة'
                    : task.scope === 'team'
                    ? 'مهمة خاصة بالمجموعة'
                    : 'مهمة خاصة لك';

                return (
                  <div key={task.id} className="py-4 first:pt-4 last:pb-1">
                    <div className="flex items-start gap-3.5">
                      <button
                        type="button"
                        disabled={busyTaskId === task.id}
                        onClick={() => void handleTaskAction(task, isDone)}
                        aria-label={isDone ? `إلغاء إتمام ${task.title}` : `إتمام ${task.title}`}
                        className={`mt-0.5 w-6 h-6 rounded-md border flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-60 ${
                          isDone
                            ? 'bg-[#0D3B2E] border-[#0D3B2E] text-white'
                            : 'bg-white border-[#B9C7C1] hover:border-[#0D3B2E]'
                        }`}
                      >
                        {isDone && <Check className="w-4 h-4" strokeWidth={2.5} />}
                      </button>

                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <h4
                            className={`text-sm font-semibold leading-snug ${
                              isDone ? 'line-through text-[#6A7F77]' : 'text-[#11241E]'
                            }`}
                          >
                            {task.title}
                          </h4>
                          <span className="text-xs font-mono tabular-nums font-semibold text-[#9E7826] whitespace-nowrap shrink-0">
                            +{task.points} نقطة
                          </span>
                        </div>

                        <p className="text-xs text-[#556B63] mt-1 leading-relaxed">
                          {task.description}
                        </p>

                        {/* Clean unboxed metadata with typographic separators */}
                        <div className="flex flex-wrap items-center gap-2 text-xs text-[#6A7F77] mt-2">
                          <span className={task.scope !== 'unified' ? 'text-[#9E7826] font-medium' : ''}>
                            {scopeLabel}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{CATEGORY_LABELS[task.category]}</span>
                          {isDone && completion && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[#0D3B2E] font-medium">
                                أُنجزت{' '}
                                {formatArabicTime(
                                  completion.completedAt,
                                  userTimeZone,
                                  appSettings.dateLocale
                                )}
                              </span>
                            </>
                          )}
                          {!isDone && (
                            <>
                              <span aria-hidden="true">·</span>
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedTaskNote(
                                    expandedTaskNote === task.id ? null : task.id
                                  )
                                }
                                className="text-[#0D3B2E] hover:underline font-medium cursor-pointer"
                              >
                                {expandedTaskNote === task.id
                                  ? 'إخفاء الملاحظة'
                                  : 'إضافة ملاحظة قبل الإتمام'}
                              </button>
                            </>
                          )}
                        </div>

                        {isDone && completion?.note && (
                          <p className="mt-2 text-xs text-[#3D524A] bg-[#F7F9F8] px-3 py-2 rounded-lg border border-[#E2E8E5]">
                            ملاحظة الإنجاز: {completion.note}
                          </p>
                        )}

                        {!isDone && expandedTaskNote === task.id && (
                          <div className="mt-3 flex flex-col sm:flex-row gap-2">
                            <input
                              type="text"
                              value={noteDrafts[task.id] || ''}
                              onChange={(e) =>
                                setNoteDrafts((prev) => ({
                                  ...prev,
                                  [task.id]: e.target.value,
                                }))
                              }
                              placeholder="اكتب نتيجة مختصرة (مثال: تواصلت مع 5 عملاء وتجاوب منهم 3)..."
                              className="flex-1 px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
                            />
                            <button
                              type="button"
                              disabled={busyTaskId === task.id}
                              onClick={() => void handleTaskAction(task, false)}
                              className="px-4 py-2 bg-[#0D3B2E] hover:bg-[#134E3D] text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                            >
                              حفظ وإتمام
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Right Sidebar Stack: Directives + Quick Status */}
        <aside className="lg:col-span-4 space-y-6">
          {/* Leadership & Goals Snapshot */}
          <section className="bg-white border border-[#E2E8E5] rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#0D3B2E]">مؤشرات التقدّم الشخصي</h3>
              <Compass className="w-4 h-4 text-[#C59B42]" />
            </div>

            <div className="space-y-3">
              <div>
                <div className="flex items-center justify-between text-xs mb-1">
                  <span className="text-[#556B63]">الجاهزية للقيادة</span>
                  <span className="font-mono tabular-nums font-semibold text-[#0D3B2E]">
                    {metrics.leadershipReadinessScore}%
                  </span>
                </div>
                <div className="w-full h-2 bg-[#EEF2F0] rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#0D3B2E] rounded-full transition-all"
                    style={{ width: `${metrics.leadershipReadinessScore}%` }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[#EEF2F0] text-xs">
                <div className="flex items-center gap-2">
                  <Flame className="w-4 h-4 text-[#C59B42] shrink-0" />
                  <div>
                    <span className="text-[#556B63] block">التزام الأسبوع</span>
                    <span className="font-mono tabular-nums font-semibold text-[#11241E]">
                      {metrics.weeklyCompletionRate}%
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#0D3B2E] shrink-0" />
                  <div>
                    <span className="text-[#556B63] block">الشارات المحققة</span>
                    <span className="font-mono tabular-nums font-semibold text-[#11241E]">
                      {metrics.earnedBadges.length} / 5
                    </span>
                  </div>
                </div>
              </div>

              <div className="pt-2 border-t border-[#EEF2F0] flex items-center justify-between text-xs">
                <span className="text-[#556B63] inline-flex items-center gap-1.5">
                  <Target className="w-3.5 h-3.5 text-[#0D3B2E]" />
                  هدف التواصل اليومي
                </span>
                <span className="font-mono tabular-nums font-semibold text-[#11241E]">
                  {currentUser.personalGoals.dailyOutreach} عملاء
                </span>
              </div>
            </div>
          </section>

          {/* Directives & Notifications Preview */}
          <section className="bg-white border border-[#E2E8E5] rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-[#0D3B2E]" />
                <h3 className="text-base font-bold text-[#0D3B2E]">التوجيهات والإشعارات</h3>
              </div>
              {unreadCount > 0 && (
                <span className="text-xs font-mono tabular-nums font-semibold text-[#9E7826]">
                  {unreadCount} جديد
                </span>
              )}
            </div>

            {recentNotifications.length === 0 ? (
              <p className="text-xs text-[#556B63] py-4 text-center">
                لا توجد إشعارات أو توجيهات حالياً.
              </p>
            ) : (
              <div className="divide-y divide-[#EEF2F0]">
                {recentNotifications.map((notif) => {
                  const isRead = notif.readBy.includes(currentUser.id);
                  return (
                    <div key={notif.id} className="py-3 first:pt-1 last:pb-1 space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <p
                          className={`text-xs font-semibold ${
                            isRead ? 'text-[#556B63]' : 'text-[#0D3B2E]'
                          }`}
                        >
                          {notif.title}
                        </p>
                        {!isRead && (
                          <button
                            type="button"
                            onClick={() => onMarkNotificationRead(notif.id)}
                            className="text-[11px] text-[#9E7826] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            تمت القراءة
                          </button>
                        )}
                      </div>
                      <p className="text-xs text-[#556B63] leading-relaxed">
                        {notif.message}
                      </p>
                      <p className="text-[11px] text-[#7D9189]">
                        من {notif.senderName} ·{' '}
                        {formatArabicTime(notif.createdAt, userTimeZone, appSettings.dateLocale)}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}

            <button
              type="button"
              onClick={() => onNavigate('notifications')}
              className="w-full py-2 px-3 border border-[#D4DDD9] hover:border-[#0D3B2E] text-[#0D3B2E] text-xs font-semibold rounded-lg transition-colors cursor-pointer"
            >
              عرض كل الإشعارات والتوجيهات
            </button>
          </section>
        </aside>
      </div>
    </div>
  );
};
