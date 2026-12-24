import React, { useEffect, useMemo, useState } from 'react';
import { Award, BellPlus, ClipboardPlus, Eye, Search, Shield, X } from 'lucide-react';
import {
  AchievementRecord,
  AppSettings,
  NotificationType,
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
  computeUserMetrics,
} from '../services/badges';
import { formatShortArabicDate, getTodayKey } from '../utils/date';

interface LeaderDashboardProps {
  currentUser: UserProfile;
  appSettings?: AppSettings;
  visibleTeams: Team[];
  visibleUsers: UserProfile[];
  tasks: TaskItem[];
  completions: TaskCompletion[];
  achievements: AchievementRecord[];
  onCreateTask: (payload: {
    title: string;
    description: string;
    scope: 'team' | 'member';
    targetTeamId?: string | null;
    targetUserId?: string | null;
    category: TaskCategory;
    points: number;
    scheduledDate?: string | null;
    isRecurringDaily: boolean;
  }) => Promise<boolean | void> | boolean | void;
  onSendNotification: (payload: {
    title: string;
    message: string;
    type: NotificationType;
    targetScope: 'team' | 'user';
    targetTeamId?: string | null;
    targetUserId?: string | null;
  }) => Promise<boolean | void> | boolean | void;
  onToggleLeadershipNomination: (
    userId: string,
    nominated: boolean
  ) => Promise<boolean | void> | void;
}

export const LeaderDashboard: React.FC<LeaderDashboardProps> = ({
  currentUser,
  appSettings = DEFAULT_APP_SETTINGS,
  visibleTeams,
  visibleUsers,
  tasks,
  completions,
  achievements,
  onCreateTask,
  onSendNotification,
  onToggleLeadershipNomination,
}) => {
  const userTimeZone = currentUser.timezone || appSettings.timezone;
  const [selectedTeamId, setSelectedTeamId] = useState<string>(
    currentUser.teamId || visibleTeams[0]?.id || ''
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [inspectedUserId, setInspectedUserId] = useState<string | null>(null);
  const [busyNominationId, setBusyNominationId] = useState<string | null>(null);

  useEffect(() => {
    if (visibleTeams.length === 0) return;
    if (!selectedTeamId || !visibleTeams.some((t) => t.id === selectedTeamId)) {
      setSelectedTeamId(currentUser.teamId || visibleTeams[0].id);
    }
  }, [visibleTeams, selectedTeamId, currentUser.teamId]);

  // Add targeted task form
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDesc, setTaskDesc] = useState('');
  const [taskScope, setTaskScope] = useState<'team' | 'member'>('member');
  const [taskTargetUserId, setTaskTargetUserId] = useState('');
  const [taskCategory, setTaskCategory] = useState<TaskCategory>('sales');
  const [taskPoints, setTaskPoints] = useState(20);
  const [taskFeedback, setTaskFeedback] = useState('');

  // Send directive form
  const [notifTitle, setNotifTitle] = useState('');
  const [notifMsg, setNotifMsg] = useState('');
  const [notifScope, setNotifScope] = useState<'team' | 'user'>('team');
  const [notifTargetUserId, setNotifTargetUserId] = useState('');
  const [notifFeedback, setNotifFeedback] = useState('');

  const activeTeam = visibleTeams.find((t) => t.id === selectedTeamId) || visibleTeams[0];

  const groupMembers = useMemo(() => {
    return visibleUsers.filter((u) => {
      if (activeTeam) return u.teamId === activeTeam.id;
      return u.id === currentUser.id;
    });
  }, [visibleUsers, activeTeam, currentUser.id]);

  const filteredMembers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return groupMembers;
    return groupMembers.filter((m) => m.name.toLowerCase().includes(q));
  }, [groupMembers, searchQuery]);

  const memberSummaries = useMemo(() => {
    return filteredMembers.map((member) => ({
      user: member,
      metrics: computeUserMetrics(member, tasks, completions, achievements),
    }));
  }, [filteredMembers, tasks, completions, achievements]);

  const teamStats = useMemo(() => {
    const allSummaries = groupMembers.map((m) =>
      computeUserMetrics(m, tasks, completions, achievements)
    );
    const avgWeekly =
      allSummaries.length > 0
        ? Math.round(
            allSummaries.reduce((sum, s) => sum + s.weeklyCompletionRate, 0) /
              allSummaries.length
          )
        : 0;
    const totalPoints = allSummaries.reduce((sum, s) => sum + s.totalPoints, 0);
    const readyCount = allSummaries.filter(
      (s) => s.leadershipReadinessScore >= 75
    ).length;
    return {
      count: groupMembers.length,
      avgWeekly,
      totalPoints,
      readyCount,
    };
  }, [groupMembers, tasks, completions, achievements]);

  const inspectedUser = groupMembers.find((m) => m.id === inspectedUserId) || null;
  const inspectedAchievements = useMemo(() => {
    if (!inspectedUser) return [];
    return achievements.filter((a) => a.userId === inspectedUser.id).slice(0, 15);
  }, [achievements, inspectedUser]);

  const handleTaskSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskTitle.trim() || !activeTeam) return;
    if (taskScope === 'member' && !taskTargetUserId) return;

    const ok = await onCreateTask({
      title: taskTitle,
      description: taskDesc || 'مهمة خاصة موجّهة من قائد المجموعة.',
      scope: taskScope,
      targetTeamId: taskScope === 'team' ? activeTeam.id : null,
      targetUserId: taskScope === 'member' ? taskTargetUserId : null,
      category: taskCategory,
      points: taskPoints,
      scheduledDate: getTodayKey(userTimeZone),
      isRecurringDaily: false,
    });
    if (ok === false) return;
    setTaskTitle('');
    setTaskDesc('');
    setTaskFeedback('تمت إضافة المهمة الخاصة بنجاح.');
    setTimeout(() => setTaskFeedback(''), 2500);
  };

  const handleNotifSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!notifTitle.trim() || !notifMsg.trim() || !activeTeam) return;
    if (notifScope === 'user' && !notifTargetUserId) return;

    const ok = await onSendNotification({
      title: notifTitle,
      message: notifMsg,
      type: 'directive',
      targetScope: notifScope,
      targetTeamId: notifScope === 'team' ? activeTeam.id : null,
      targetUserId: notifScope === 'user' ? notifTargetUserId : null,
    });
    if (ok === false) return;
    setNotifTitle('');
    setNotifMsg('');
    setNotifFeedback('تم إرسال التوجيه لأعضاء المجموعة.');
    setTimeout(() => setNotifFeedback(''), 2500);
  };

  return (
    <div className="space-y-6">
      {/* Header & Strict Privacy Scope Notice */}
      <section className="bg-white border border-[#E2E8E5] rounded-2xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-[#EEF2F0]">
          <div>
            <h2 className="text-xl font-bold text-[#0D3B2E]">لوحة قائد الفريق</h2>
            <p className="text-xs text-[#556B63] mt-1 inline-flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5 text-[#0D3B2E]" />
              <span>
                نطاق الخصوصية: تعرض هذه اللوحة أعضاء{' '}
                <strong className="text-[#11241E]">
                  {activeTeam ? activeTeam.name : appSettings.teamName}
                </strong>{' '}
                فقط دون أي مجموعات أخرى · القيادة المرجعية: {appSettings.teamLeaderName} (
                {appSettings.countryName})
              </span>
            </p>
          </div>

          {visibleTeams.length > 1 && (
            <select
              value={activeTeam?.id || ''}
              onChange={(e) => {
                setSelectedTeamId(e.target.value);
                setInspectedUserId(null);
              }}
              aria-label="اختيار المجموعة"
              className="px-3.5 py-2 text-xs font-medium bg-white border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
            >
              {visibleTeams.map((team) => (
                <option key={team.id} value={team.id}>
                  {team.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-6 pt-5">
          <div>
            <p className="text-xs text-[#556B63]">أعضاء المجموعة</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-[#0D3B2E] mt-1">
              {teamStats.count}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#556B63]">متوسط الالتزام الأسبوعي</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-[#11241E] mt-1">
              {teamStats.avgWeekly}%
            </p>
          </div>
          <div>
            <p className="text-xs text-[#556B63]">مجموع نقاط المجموعة</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-[#11241E] mt-1">
              {teamStats.totalPoints}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#556B63]">مرشحون جاهزون للقيادة</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-[#9E7826] mt-1">
              {teamStats.readyCount}
            </p>
          </div>
        </div>
      </section>

      {/* Members Commitment Table */}
      <section className="bg-white border border-[#E2E8E5] rounded-2xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-lg font-bold text-[#0D3B2E]">متابعة أعضاء المجموعة</h3>
            <p className="text-xs text-[#556B63]">
              مراقبة الإنجاز اليومي والأسبوعي وترشيح الملتزمين لمسار القيادة
            </p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-[#6A7F77] absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث باسم العضو..."
              className="w-full pr-9 pl-3 py-2 text-xs bg-[#F7F9F8] border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right border-collapse">
            <thead>
              <tr className="border-b border-[#E2E8E5] text-xs text-[#556B63]">
                <th className="py-3 font-medium">العضو</th>
                <th className="py-3 font-medium">إنجاز اليوم</th>
                <th className="py-3 font-medium">التزام الأسبوع</th>
                <th className="py-3 font-medium">السلسلة</th>
                <th className="py-3 font-medium">النقاط</th>
                <th className="py-3 font-medium">الجاهزية القيادية</th>
                <th className="py-3 font-medium text-left">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF2F0] text-sm">
              {memberSummaries.map(({ user, metrics }) => (
                <tr key={user.id} className="hover:bg-[#F7F9F8] transition-colors">
                  <td className="py-3.5">
                    <div className="font-semibold text-[#11241E]">{user.name}</div>
                    <div className="text-xs text-[#6A7F77]">{ROLE_LABELS[user.role]}</div>
                  </td>
                  <td className="py-3.5 font-mono tabular-nums text-xs">
                    {metrics.todayCompletedCount}/{metrics.todayTasksCount} ({metrics.todayCompletionRate}%)
                  </td>
                  <td className="py-3.5 font-mono tabular-nums text-xs font-semibold text-[#0D3B2E]">
                    {metrics.weeklyCompletionRate}%
                  </td>
                  <td className="py-3.5 font-mono tabular-nums text-xs">
                    {metrics.streakDays} أيام
                  </td>
                  <td className="py-3.5 font-mono tabular-nums text-xs font-semibold text-[#9E7826]">
                    {metrics.totalPoints}
                  </td>
                  <td className="py-3.5">
                    <div className="flex items-center gap-2">
                      <span className="font-mono tabular-nums text-xs font-semibold text-[#11241E]">
                        {metrics.leadershipReadinessScore}%
                      </span>
                      {user.leadershipNominated && (
                        <span className="text-[11px] text-[#9E7826] font-medium">
                          · مرشّح
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="py-3.5 text-left whitespace-nowrap">
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setInspectedUserId(user.id)}
                        className="px-2.5 py-1.5 text-xs font-medium text-[#0D3B2E] border border-[#D4DDD9] hover:border-[#0D3B2E] rounded-md inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>السجل</span>
                      </button>
                      {user.role === 'member' && (
                        <button
                          type="button"
                          disabled={busyNominationId === user.id}
                          onClick={() => {
                            setBusyNominationId(user.id);
                            void Promise.resolve(
                              onToggleLeadershipNomination(user.id, !user.leadershipNominated)
                            ).finally(() => setBusyNominationId(null));
                          }}
                          className={`px-2.5 py-1.5 text-xs font-medium rounded-md inline-flex items-center gap-1 cursor-pointer disabled:opacity-60 ${
                            user.leadershipNominated
                              ? 'bg-[#FBF8EE] text-[#9E7826] border border-[#E7D5A7]'
                              : 'bg-[#0D3B2E] text-white hover:bg-[#134E3D]'
                          }`}
                        >
                          <Award className="w-3.5 h-3.5" />
                          <span>
                            {user.leadershipNominated ? 'إلغاء الترشيح' : 'ترشيح للقيادة'}
                          </span>
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Member Achievement Drawer */}
        {inspectedUser && (
          <div className="mt-4 p-5 rounded-xl bg-[#F7F9F8] border border-[#D4DDD9] space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-sm font-bold text-[#0D3B2E]">
                  سجل إنجازات العضو: {inspectedUser.name}
                </h4>
                <p className="text-xs text-[#556B63]">آخر 15 إنجازاً موثقاً</p>
              </div>
              <button
                type="button"
                onClick={() => setInspectedUserId(null)}
                className="p-1.5 text-[#556B63] hover:text-[#0D3B2E] cursor-pointer"
                aria-label="إغلاق السجل"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {inspectedAchievements.length === 0 ? (
              <p className="text-xs text-[#556B63]">لا توجد إنجازات مسجلة لهذا العضو بعد.</p>
            ) : (
              <div className="divide-y divide-[#E2E8E5]">
                {inspectedAchievements.map((ach) => (
                  <div key={ach.id} className="py-2.5 flex items-center justify-between gap-4">
                    <div>
                      <p className="text-xs font-semibold text-[#11241E]">{ach.title}</p>
                      <p className="text-[11px] text-[#6A7F77]">
                        {CATEGORY_LABELS[ach.category]} ·{' '}
                        {formatShortArabicDate(ach.dateKey, userTimeZone, appSettings.dateLocale)}
                        {ach.note ? ` · ${ach.note}` : ''}
                      </p>
                    </div>
                    <span className="text-xs font-mono tabular-nums font-semibold text-[#9E7826]">
                      +{ach.points}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Targeted Task Creation + Leader Directives */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <section className="bg-white border border-[#E2E8E5] rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2 pb-3 border-b border-[#EEF2F0]">
            <ClipboardPlus className="w-5 h-5 text-[#0D3B2E]" />
            <h3 className="text-base font-bold text-[#0D3B2E]">
              إضافة مهمة خاصة للمجموعة أو عضو
            </h3>
          </div>

          <form onSubmit={(e) => void handleTaskSubmit(e)} className="space-y-3.5">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#11241E] mb-1">
                  نطاق المهمة
                </label>
                <select
                  value={taskScope}
                  onChange={(e) => setTaskScope(e.target.value as 'team' | 'member')}
                  className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
                >
                  <option value="member">عضو محدد في المجموعة</option>
                  <option value="team">المجموعة كاملة</option>
                </select>
              </div>
              {taskScope === 'member' ? (
                <div>
                  <label className="block text-xs font-medium text-[#11241E] mb-1">
                    اختر العضو
                  </label>
                  <select
                    value={taskTargetUserId}
                    onChange={(e) => setTaskTargetUserId(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
                  >
                    <option value="">-- اختر عضواً --</option>
                    {groupMembers.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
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
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-[#11241E] mb-1">
                عنوان المهمة الخاصة
              </label>
              <input
                type="text"
                value={taskTitle}
                onChange={(e) => setTaskTitle(e.target.value)}
                placeholder="مثال: إجراء مكالمتي متابعة بإشراف القائد"
                className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
                required
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[#11241E] mb-1">
                  الوصف والتوجيه
                </label>
                <input
                  type="text"
                  value={taskDesc}
                  onChange={(e) => setTaskDesc(e.target.value)}
                  placeholder="تفاصيل التنفيذ المطلوبة..."
                  className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#11241E] mb-1">
                  النقاط
                </label>
                <input
                  type="number"
                  min={5}
                  max={100}
                  value={taskPoints}
                  onChange={(e) => setTaskPoints(Number(e.target.value))}
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
              <button
                type="submit"
                className="px-4 py-2 bg-[#0D3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
              >
                إسناد المهمة لليوم
              </button>
              {taskFeedback && (
                <span className="text-xs font-medium text-[#0D3B2E]">{taskFeedback}</span>
              )}
            </div>
          </form>
        </section>

        {/* Leader Directive Form */}
        <section className="bg-white border border-[#E2E8E5] rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2 pb-3 border-b border-[#EEF2F0]">
            <BellPlus className="w-5 h-5 text-[#C59B42]" />
            <h3 className="text-base font-bold text-[#0D3B2E]">
              إرسال توجيه أو إشعار تحفيزي
            </h3>
          </div>

          <form onSubmit={(e) => void handleNotifSubmit(e)} className="space-y-3.5">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#11241E] mb-1">
                  المستهدفون
                </label>
                <select
                  value={notifScope}
                  onChange={(e) => setNotifScope(e.target.value as 'team' | 'user')}
                  className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
                >
                  <option value="team">جميع أعضاء المجموعة</option>
                  <option value="user">عضو محدد</option>
                </select>
              </div>
              {notifScope === 'user' && (
                <div>
                  <label className="block text-xs font-medium text-[#11241E] mb-1">
                    العضو
                  </label>
                  <select
                    value={notifTargetUserId}
                    onChange={(e) => setNotifTargetUserId(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
                  >
                    <option value="">-- اختر عضواً --</option>
                    {groupMembers.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-[#11241E] mb-1">
                عنوان التوجيه
              </label>
              <input
                type="text"
                value={notifTitle}
                onChange={(e) => setNotifTitle(e.target.value)}
                placeholder="مثال: تذكير بلقاء المتابعة المسائي"
                className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#11241E] mb-1">
                نص التوجيه
              </label>
              <textarea
                rows={2}
                value={notifMsg}
                onChange={(e) => setNotifMsg(e.target.value)}
                placeholder="اكتب رسالتك التوجيهية أو التحفيزية..."
                className="w-full px-3 py-2 text-xs bg-white border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
                required
              />
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
              <button
                type="submit"
                className="px-4 py-2 bg-[#C59B42] hover:bg-[#D8B460] text-[#07221A] text-xs font-semibold rounded-lg transition-colors cursor-pointer"
              >
                إرسال التوجيه
              </button>
              {notifFeedback && (
                <span className="text-xs font-medium text-[#0D3B2E]">{notifFeedback}</span>
              )}
            </div>
          </form>
        </section>
      </div>
    </div>
  );
};
