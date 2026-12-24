import {
  AchievementRecord,
  AppDatabase,
  NotificationItem,
  TaskCompletion,
  TaskItem,
  Team,
  UserProfile,
} from '../types/domain';

export function canAccessUser(viewer: UserProfile, targetUser: UserProfile): boolean {
  if (viewer.role === 'admin') return true;
  if (viewer.id === targetUser.id) return true;
  if (viewer.role === 'leader') {
    return Boolean(viewer.teamId && targetUser.teamId === viewer.teamId);
  }
  return false;
}

export function getVisibleUsers(db: AppDatabase, viewer: UserProfile): UserProfile[] {
  if (viewer.role === 'admin') {
    return db.users;
  }
  if (viewer.role === 'leader') {
    return db.users.filter(
      (u) => u.id === viewer.id || (Boolean(viewer.teamId) && u.teamId === viewer.teamId)
    );
  }
  return db.users.filter((u) => u.id === viewer.id);
}

export function getVisibleTeams(db: AppDatabase, viewer: UserProfile): Team[] {
  if (viewer.role === 'admin') {
    return db.teams;
  }
  if (!viewer.teamId) return [];
  return db.teams.filter((t) => t.id === viewer.teamId);
}

export function getVisibleTasksForViewer(db: AppDatabase, viewer: UserProfile): TaskItem[] {
  if (viewer.role === 'admin') {
    return db.tasks;
  }
  if (viewer.role === 'leader') {
    const teamUserIds = new Set(getVisibleUsers(db, viewer).map((u) => u.id));
    return db.tasks.filter((task) => {
      if (task.scope === 'unified') return true;
      if (task.scope === 'team') return task.targetTeamId === viewer.teamId;
      if (task.scope === 'member') return Boolean(task.targetUserId && teamUserIds.has(task.targetUserId));
      return false;
    });
  }
  // Member: ONLY unified tasks, tasks for their own team, or tasks assigned directly to them
  return db.tasks.filter((task) => {
    if (task.scope === 'unified') return true;
    if (task.scope === 'team') return Boolean(viewer.teamId && task.targetTeamId === viewer.teamId);
    if (task.scope === 'member') return task.targetUserId === viewer.id;
    return false;
  });
}

export function getVisibleCompletions(db: AppDatabase, viewer: UserProfile): TaskCompletion[] {
  const allowedIds = new Set(getVisibleUsers(db, viewer).map((u) => u.id));
  return db.completions.filter((c) => allowedIds.has(c.userId));
}

export function getVisibleAchievements(db: AppDatabase, viewer: UserProfile): AchievementRecord[] {
  const allowedIds = new Set(getVisibleUsers(db, viewer).map((u) => u.id));
  return db.achievements.filter((a) => allowedIds.has(a.userId));
}

export function getVisibleNotifications(db: AppDatabase, viewer: UserProfile): NotificationItem[] {
  if (viewer.role === 'admin') {
    return db.notifications;
  }
  return db.notifications.filter((n) => {
    if (n.senderId === viewer.id) return true;
    if (n.targetScope === 'all') return true;
    if (n.targetScope === 'team') return Boolean(viewer.teamId && n.targetTeamId === viewer.teamId);
    if (n.targetScope === 'user') return n.targetUserId === viewer.id;
    return false;
  });
}
