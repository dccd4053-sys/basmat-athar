import {
  AchievementRecord,
  BadgeDefinition,
  TaskCategory,
  TaskCompletion,
  TaskItem,
  UserProfile,
} from '../types/domain';
import { getLastNDaysKeys, getOffsetDateKey, getTodayKey, toDateKey } from '../utils/date';

export const BADGE_DEFINITIONS: BadgeDefinition[] = [
  {
    id: 'badge_first_step',
    title: 'خطوة البداية',
    description: 'إتمام أول 3 مهام يومية بنجاح وتوثيق أثرها.',
    criterionLabel: '3 مهام منجزة',
    thresholdType: 'completions_count',
    thresholdValue: 3,
    tier: 'emerald',
  },
  {
    id: 'badge_streak_7',
    title: 'نبض الالتزام',
    description: 'الحفاظ على إنجاز يومي متواصل لمدة 5 أيام متتالية.',
    criterionLabel: '5 أيام التزام متتالية',
    thresholdType: 'streak_days',
    thresholdValue: 5,
    tier: 'emerald',
  },
  {
    id: 'badge_learner',
    title: 'طالب التميّز',
    description: 'إتمام 5 مهام في التطوير المهاري وبناء القدرات.',
    criterionLabel: '5 مهام تطوير مهاري',
    thresholdType: 'training_count',
    thresholdValue: 5,
    tier: 'gold',
  },
  {
    id: 'badge_points_250',
    title: 'صانع الأثر',
    description: 'تجاوز حاجز 250 نقطة من الإنجاز اليومي والميداني.',
    criterionLabel: '250 نقطة مكتسبة',
    thresholdType: 'total_points',
    thresholdValue: 250,
    tier: 'gold',
  },
  {
    id: 'badge_leader_ready',
    title: 'سفير القيادة',
    description: 'بلوغ جاهزية قيادية 80% فأكثر بالالتزام والتطوير المستمر.',
    criterionLabel: 'جاهزية قيادية 80%',
    thresholdType: 'leadership_ready',
    thresholdValue: 80,
    tier: 'executive',
  },
];

export const CATEGORY_LABELS: Record<TaskCategory | 'milestone', string> = {
  sales: 'البيع والتواصل',
  followup: 'المتابعة وبناء الثقة',
  training: 'التطوير المهاري',
  leadership: 'القيادة والعمل الجماعي',
  milestone: 'إنجاز ميداني',
};

export const ROLE_LABELS: Record<UserProfile['role'], string> = {
  admin: 'مدير النظام',
  leader: 'قائد الفريق',
  member: 'عضو',
};

function normalizeCreatedDateKey(createdAt: string, timeZone?: string | null): string {
  if (!createdAt) return '2025-01-01';
  if (/^\d{4}-\d{2}-\d{2}$/.test(createdAt)) return createdAt;
  const parsed = new Date(createdAt);
  if (Number.isNaN(parsed.getTime())) return createdAt.slice(0, 10);
  return toDateKey(parsed, timeZone);
}

export function isTaskApplicableForUserOnDate(
  task: TaskItem,
  user: UserProfile,
  dateKey: string
): boolean {
  if (!task.active) return false;

  const createdKey = normalizeCreatedDateKey(task.createdAt, user.timezone);
  const dateMatches = task.isRecurringDaily
    ? task.id.startsWith('task_daily_')
      ? dateKey >= '2025-01-01'
      : createdKey <= dateKey
    : task.scheduledDate === dateKey;

  if (!dateMatches) return false;

  if (task.scope === 'unified') return true;
  if (task.scope === 'team') return Boolean(user.teamId && task.targetTeamId === user.teamId);
  if (task.scope === 'member') return task.targetUserId === user.id;
  return false;
}

export function calculateUserStreak(
  userId: string,
  completions: TaskCompletion[],
  timeZone?: string | null
): number {
  const userDates = new Set(
    completions.filter((c) => c.userId === userId).map((c) => c.dateKey)
  );
  if (userDates.size === 0) return 0;

  const today = getTodayKey(timeZone);
  let streak = 0;
  // Check starting from today; if nothing today yet, check starting from yesterday
  const startOffset = userDates.has(today) ? 0 : 1;
  for (let i = startOffset; i < 60; i++) {
    const key = getOffsetDateKey(-i, timeZone);
    if (userDates.has(key)) {
      streak++;
    } else {
      break;
    }
  }
  return streak;
}

export interface UserMetricsSummary {
  todayTasksCount: number;
  todayCompletedCount: number;
  todayCompletionRate: number;
  todayPoints: number;
  totalPoints: number;
  streakDays: number;
  weeklyCompletionRate: number;
  monthlyCompletionRate: number;
  totalCompletions: number;
  trainingCompletions: number;
  leadershipReadinessScore: number;
  earnedBadges: BadgeDefinition[];
}

export function computeUserMetrics(
  user: UserProfile,
  tasks: TaskItem[],
  completions: TaskCompletion[],
  achievements: AchievementRecord[]
): UserMetricsSummary {
  const today = getTodayKey(user.timezone);
  const userCompletions = completions.filter((c) => c.userId === user.id);
  const userAchievements = achievements.filter((a) => a.userId === user.id);

  const todayTasks = tasks.filter((t) => isTaskApplicableForUserOnDate(t, user, today));
  const todayTaskIds = new Set(todayTasks.map((t) => t.id));
  const todayDone = userCompletions.filter(
    (c) => c.dateKey === today && todayTaskIds.has(c.taskId)
  );

  const todayCompletionRate =
    todayTasks.length > 0 ? Math.round((todayDone.length / todayTasks.length) * 100) : 0;

  const todayPoints =
    userCompletions
      .filter((c) => c.dateKey === today)
      .reduce((sum, c) => sum + c.pointsEarned, 0) +
    userAchievements
      .filter(
        (a) =>
          a.dateKey === today &&
          (a.source === 'manual' || a.source === 'migrated_legacy')
      )
      .reduce((sum, a) => sum + a.points, 0);

  const totalPoints =
    userCompletions.reduce((sum, c) => sum + c.pointsEarned, 0) +
    userAchievements
      .filter((a) => a.source === 'manual' || a.source === 'migrated_legacy')
      .reduce((sum, a) => sum + a.points, 0);

  const streakDays = calculateUserStreak(user.id, userCompletions, user.timezone);

  const computePeriodRate = (days: number): number => {
    const keys = getLastNDaysKeys(days, user.timezone);
    let expected = 0;
    let done = 0;
    for (const key of keys) {
      const dayTasks = tasks.filter((t) => isTaskApplicableForUserOnDate(t, user, key));
      expected += dayTasks.length;
      const dayTaskIds = new Set(dayTasks.map((t) => t.id));
      done += userCompletions.filter(
        (c) => c.dateKey === key && dayTaskIds.has(c.taskId)
      ).length;
    }
    return expected > 0 ? Math.min(100, Math.round((done / expected) * 100)) : 0;
  };

  const weeklyCompletionRate = computePeriodRate(7);
  const monthlyCompletionRate = computePeriodRate(30);

  const taskMap = new Map(tasks.map((t) => [t.id, t]));
  const trainingCompletions = userCompletions.filter(
    (c) => taskMap.get(c.taskId)?.category === 'training'
  ).length;

  // Transparent leadership readiness formula based on real commitment & training
  const streakFactor = Math.min(100, (streakDays / 7) * 100);
  const trainingFactor = Math.min(100, (trainingCompletions / 6) * 100);
  const leadershipReadinessScore = Math.round(
    weeklyCompletionRate * 0.45 + streakFactor * 0.3 + trainingFactor * 0.25
  );

  const earnedBadges = BADGE_DEFINITIONS.filter((badge) => {
    switch (badge.thresholdType) {
      case 'completions_count':
        return userCompletions.length >= badge.thresholdValue;
      case 'streak_days':
        return streakDays >= badge.thresholdValue;
      case 'training_count':
        return trainingCompletions >= badge.thresholdValue;
      case 'total_points':
        return totalPoints >= badge.thresholdValue;
      case 'leadership_ready':
        return leadershipReadinessScore >= badge.thresholdValue;
      default:
        return false;
    }
  });

  return {
    todayTasksCount: todayTasks.length,
    todayCompletedCount: todayDone.length,
    todayCompletionRate,
    todayPoints,
    totalPoints,
    streakDays,
    weeklyCompletionRate,
    monthlyCompletionRate,
    totalCompletions: userCompletions.length,
    trainingCompletions,
    leadershipReadinessScore,
    earnedBadges,
  };
}
