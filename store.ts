import {
  AchievementRecord,
  AchievementType,
  AppDatabase,
  AppSettings,
  NotificationItem,
  PersonalGoals,
  TaskCategory,
  TaskItem,
  TaskScope,
  Team,
  UserProfile,
  UserRole,
} from '../types/domain';
import { DEFAULT_APP_SETTINGS } from '../config/defaults';
import { createInitialDatabase } from '../data/seed';
import { createId, hashPassword } from '../utils/crypto';
import { getTodayKey, isValidTimeZone } from '../utils/date';

export const DEFAULT_ACHIEVEMENT_TYPES: AchievementType[] = [
  {
    id: 'atype_deal',
    title: 'إغلاق طلبية عميل جديد',
    description: 'توثيق بيع مباشر ناجح لعميل جديد.',
    points: 25,
    active: true,
  },
  {
    id: 'atype_presentation',
    title: 'عرض تعريفي مباشر أو مرئي',
    description: 'تقديم شرح متكامل عن المنتجات أو الفرصة.',
    points: 15,
    active: true,
  },
  {
    id: 'atype_support',
    title: 'دعم ومساعدة زميل في الفريق',
    description: 'مشاركة خبرة أو مرافقة زميل في مكالمة تعريفية.',
    points: 10,
    active: true,
  },
  {
    id: 'atype_recruit',
    title: 'استقطاب وتأهيل عضو جديد',
    description: 'انضمام عضو جديد وبداية خطواته الأولى.',
    points: 40,
    active: true,
  },
];

const DB_STORAGE_KEY = 'basmat_athar_db_v1';
const SESSION_STORAGE_KEY = 'basmat_athar_session_user_v1';

export async function loadDatabase(): Promise<AppDatabase> {
  try {
    const raw = localStorage.getItem(DB_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as AppDatabase;
      if (parsed && Array.isArray(parsed.users) && Array.isArray(parsed.tasks)) {
        return {
          ...parsed,
          settings: {
            ...DEFAULT_APP_SETTINGS,
            ...(parsed.settings || {}),
          },
        };
      }
    }
  } catch {
    // Corrupted localStorage falls back cleanly to initial seed
  }
  const initial = await createInitialDatabase();
  saveDatabase(initial);
  return initial;
}

export function saveDatabase(db: AppDatabase): void {
  localStorage.setItem(DB_STORAGE_KEY, JSON.stringify(db));
}

export function getSavedSessionUserId(): string | null {
  return localStorage.getItem(SESSION_STORAGE_KEY);
}

export function setSavedSessionUserId(userId: string | null): void {
  if (userId) {
    localStorage.setItem(SESSION_STORAGE_KEY, userId);
  } else {
    localStorage.removeItem(SESSION_STORAGE_KEY);
  }
}

export async function resetDatabaseToDemo(): Promise<AppDatabase> {
  const initial = await createInitialDatabase();
  saveDatabase(initial);
  return initial;
}

export function toggleTaskCompletionInDb(
  db: AppDatabase,
  user: UserProfile,
  task: TaskItem,
  dateKey: string,
  note: string
): AppDatabase {
  const existing = db.completions.find(
    (c) => c.taskId === task.id && c.userId === user.id && c.dateKey === dateKey
  );

  if (existing) {
    return {
      ...db,
      completions: db.completions.filter((c) => c.id !== existing.id),
      achievements: db.achievements.filter(
        (a) => !(a.userId === user.id && a.dateKey === dateKey && a.title === task.title && a.source === 'task')
      ),
    };
  }

  const nowIso = new Date().toISOString();
  const completionId = createId('comp');
  const achievementId = createId('ach');

  return {
    ...db,
    completions: [
      {
        id: completionId,
        taskId: task.id,
        userId: user.id,
        dateKey,
        pointsEarned: task.points,
        note: note.trim(),
        completedAt: nowIso,
      },
      ...db.completions,
    ],
    achievements: [
      {
        id: achievementId,
        userId: user.id,
        title: task.title,
        category: task.category,
        points: task.points,
        note: note.trim(),
        dateKey,
        source: 'task',
        createdAt: nowIso,
      },
      ...db.achievements,
    ],
  };
}

export function addManualAchievementInDb(
  db: AppDatabase,
  userId: string,
  title: string,
  note: string,
  points: number
): AppDatabase {
  const nowIso = new Date().toISOString();
  const dateKey = getTodayKey();
  const record: AchievementRecord = {
    id: createId('ach'),
    userId,
    title: title.trim(),
    category: 'milestone',
    points,
    note: note.trim(),
    dateKey,
    source: 'manual',
    createdAt: nowIso,
  };
  return {
    ...db,
    achievements: [record, ...db.achievements],
  };
}

export function updatePersonalGoalsInDb(
  db: AppDatabase,
  userId: string,
  goals: PersonalGoals
): AppDatabase {
  return {
    ...db,
    users: db.users.map((u) => (u.id === userId ? { ...u, personalGoals: goals } : u)),
  };
}

export interface CreateTaskPayload {
  title: string;
  description: string;
  scope: TaskScope;
  targetTeamId?: string | null;
  targetUserId?: string | null;
  category: TaskCategory;
  points: number;
  scheduledDate?: string | null;
  isRecurringDaily: boolean;
  createdBy: string;
}

export function createTaskInDb(db: AppDatabase, payload: CreateTaskPayload): AppDatabase {
  const nowIso = new Date().toISOString();
  const newTask: TaskItem = {
    id: createId('task'),
    title: payload.title.trim(),
    description: payload.description.trim(),
    scope: payload.scope,
    targetTeamId: payload.scope === 'team' ? payload.targetTeamId ?? null : null,
    targetUserId: payload.scope === 'member' ? payload.targetUserId ?? null : null,
    category: payload.category,
    points: Math.max(5, Math.min(100, payload.points)),
    scheduledDate: payload.isRecurringDaily ? null : payload.scheduledDate || getTodayKey(),
    isRecurringDaily: payload.isRecurringDaily,
    active: true,
    createdBy: payload.createdBy,
    createdAt: nowIso,
  };

  return {
    ...db,
    tasks: [newTask, ...db.tasks],
  };
}

export function toggleTaskActiveInDb(db: AppDatabase, taskId: string): AppDatabase {
  return {
    ...db,
    tasks: db.tasks.map((t) => (t.id === taskId ? { ...t, active: !t.active } : t)),
  };
}

export function deleteTaskInDb(db: AppDatabase, taskId: string): AppDatabase {
  return {
    ...db,
    tasks: db.tasks.filter((t) => t.id !== taskId),
  };
}

export function createNotificationInDb(
  db: AppDatabase,
  payload: Omit<NotificationItem, 'id' | 'readBy' | 'createdAt'>
): AppDatabase {
  const notif: NotificationItem = {
    ...payload,
    id: createId('notif'),
    readBy: [],
    createdAt: new Date().toISOString(),
  };
  return {
    ...db,
    notifications: [notif, ...db.notifications],
  };
}

export function markNotificationReadInDb(
  db: AppDatabase,
  notificationId: string,
  userId: string
): AppDatabase {
  return {
    ...db,
    notifications: db.notifications.map((n) =>
      n.id === notificationId && !n.readBy.includes(userId)
        ? { ...n, readBy: [...n.readBy, userId] }
        : n
    ),
  };
}

export function markAllNotificationsReadInDb(
  db: AppDatabase,
  notificationIds: string[],
  userId: string
): AppDatabase {
  const idSet = new Set(notificationIds);
  return {
    ...db,
    notifications: db.notifications.map((n) =>
      idSet.has(n.id) && !n.readBy.includes(userId)
        ? { ...n, readBy: [...n.readBy, userId] }
        : n
    ),
  };
}

export async function createUserInDb(
  db: AppDatabase,
  payload: {
    name: string;
    email: string;
    password: string;
    role: UserRole;
    teamId: string | null;
    phone?: string;
  }
): Promise<AppDatabase> {
  const passwordHash = await hashPassword(payload.password);
  const newUser: UserProfile = {
    id: createId('user'),
    name: payload.name.trim(),
    email: payload.email.trim().toLowerCase(),
    passwordHash,
    role: payload.role,
    teamId: payload.teamId,
    active: true,
    joinedAt: getTodayKey(),
    phone: payload.phone?.trim() || '',
    personalGoals: {
      dailyOutreach: 4,
      dailyFollowUps: 3,
      weeklyPresentations: 3,
      monthlyNewMembers: 2,
    },
  };
  return {
    ...db,
    users: [...db.users, newUser],
  };
}

export function updateUserRoleOrTeamInDb(
  db: AppDatabase,
  userId: string,
  updates: Partial<
    Pick<
      UserProfile,
      'role' | 'teamId' | 'active' | 'approvalStatus' | 'leadershipNominated'
    >
  >
): AppDatabase {
  const nextUsers = db.users.map((u) => (u.id === userId ? { ...u, ...updates } : u));
  const updatedUser = nextUsers.find((u) => u.id === userId);
  const nextTeams = db.teams.map((t) => {
    if (
      updatedUser &&
      t.leaderId === updatedUser.id &&
      (updatedUser.role !== 'leader' || !updatedUser.active || t.id !== updatedUser.teamId)
    ) {
      return { ...t, leaderId: '' };
    }
    if (
      updatedUser &&
      updatedUser.role === 'leader' &&
      updatedUser.active &&
      updatedUser.teamId &&
      t.id === updatedUser.teamId
    ) {
      return { ...t, leaderId: updatedUser.id };
    }
    return t;
  });
  return {
    ...db,
    users: nextUsers,
    teams: nextTeams,
  };
}

export function createTeamInDb(
  db: AppDatabase,
  name: string,
  description: string,
  leaderId: string
): AppDatabase {
  const newTeam: Team = {
    id: createId('team'),
    name: name.trim(),
    description: description.trim(),
    leaderId,
    createdAt: getTodayKey(),
  };
  const updatedUsers = leaderId
    ? db.users.map((u) =>
        u.id === leaderId
          ? { ...u, teamId: newTeam.id, role: u.role === 'member' ? ('leader' as const) : u.role }
          : u
      )
    : db.users;

  return {
    ...db,
    teams: [...db.teams, newTeam],
    users: updatedUsers,
  };
}

export function updateAppSettingsInDb(
  db: AppDatabase,
  updates: Partial<AppSettings>
): AppDatabase {
  const current = { ...DEFAULT_APP_SETTINGS, ...(db.settings || {}) };
  const merged: AppSettings = {
    ...current,
    ...updates,
    appName: (updates.appName ?? current.appName).trim(),
    teamName: (updates.teamName ?? current.teamName).trim(),
    teamLeaderName: (updates.teamLeaderName ?? current.teamLeaderName).trim(),
    countryName: (updates.countryName ?? current.countryName).trim(),
    countryCode: (updates.countryCode ?? current.countryCode).trim().toUpperCase(),
    currencyName: (updates.currencyName ?? current.currencyName).trim(),
    currencyCode: (updates.currencyCode ?? current.currencyCode).trim().toUpperCase(),
    timezone: (updates.timezone ?? current.timezone).trim(),
    dateLocale: (updates.dateLocale ?? current.dateLocale).trim(),
  };

  if (
    !merged.appName ||
    !merged.teamName ||
    !merged.teamLeaderName ||
    !merged.countryName ||
    !merged.currencyName ||
    !merged.timezone ||
    !merged.dateLocale
  ) {
    throw new Error('يرجى استيفاء جميع حقول الهوية والإعدادات الإقليمية.');
  }

  if (!/^[A-Z]{2}$/.test(merged.countryCode)) {
    throw new Error('رمز الدولة يجب أن يتكون من حرفين مثل YE.');
  }

  if (!/^[A-Z]{3,10}$/.test(merged.currencyCode)) {
    throw new Error('رمز العملة يجب أن يتكون من أحرف قياسية مثل YER.');
  }

  if (!isValidTimeZone(merged.timezone)) {
    throw new Error('المنطقة الزمنية غير صالحة؛ يرجى اختيار منطقة قياسية مثل Asia/Aden.');
  }

  return {
    ...db,
    settings: merged,
  };
}

export function downloadCsvReport(filename: string, headers: string[], rows: (string | number)[][]): void {
  const escapeCell = (val: string | number) => {
    const str = String(val ?? '');
    return `"${str.replace(/"/g, '""')}"`;
  };
  const csvContent =
    '\uFEFF' +
    [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportDatabaseJson(db: AppDatabase): void {
  const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `basmat-athar-backup-${getTodayKey()}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
