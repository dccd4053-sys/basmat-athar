import { supabase } from '../lib/supabase';
import { DEFAULT_APP_SETTINGS } from '../config/defaults';
import {
  AchievementRecord,
  AchievementType,
  AppDatabase,
  AppSettings,
  AuditLogEntry,
  NotificationItem,
  NotificationType,
  PersonalGoals,
  TaskCategory,
  TaskCompletion,
  TaskItem,
  TaskScope,
  Team,
  TeamOption,
  UserProfile,
  UserRole,
} from '../types/domain';
import { createId } from '../utils/crypto';
import { getTodayKey } from '../utils/date';
import { SafeBackupBundle } from './backupAndMigration';

function requireClient() {
  if (!supabase) {
    throw new Error('لم يتم ربط Supabase بعد.');
  }
  return supabase;
}

function mapProfileRow(row: Record<string, unknown>): UserProfile {
  return {
    id: String(row.id),
    name: String(row.name || ''),
    email: String(row.email || ''),
    role: (row.role as UserRole) || 'member',
    teamId: (row.team_id as string | null) ?? null,
    requestedTeamId: (row.requested_team_id as string | null) ?? null,
    approvalStatus: (row.approval_status as UserProfile['approvalStatus']) || 'pending',
    active: Boolean(row.active),
    joinedAt: String(row.joined_at || ''),
    phone: String(row.phone || ''),
    timezone: (row.timezone as string | null) ?? null,
    leadershipNominated: Boolean(row.leadership_nominated),
    personalGoals: {
      dailyOutreach: Number(row.daily_outreach ?? 4),
      dailyFollowUps: Number(row.daily_follow_ups ?? 3),
      weeklyPresentations: Number(row.weekly_presentations ?? 3),
      monthlyNewMembers: Number(row.monthly_new_members ?? 2),
    },
  };
}

function mapAppSettingsRow(row: Record<string, unknown> | null | undefined): AppSettings {
  if (!row) return { ...DEFAULT_APP_SETTINGS };
  return {
    appName: String(row.app_name || DEFAULT_APP_SETTINGS.appName),
    teamName: String(row.team_name || DEFAULT_APP_SETTINGS.teamName),
    teamLeaderName: String(row.team_leader_name || DEFAULT_APP_SETTINGS.teamLeaderName),
    countryName: String(row.country_name || DEFAULT_APP_SETTINGS.countryName),
    countryCode: String(row.country_code || DEFAULT_APP_SETTINGS.countryCode),
    currencyName: String(row.currency_name || DEFAULT_APP_SETTINGS.currencyName),
    currencyCode: String(row.currency_code || DEFAULT_APP_SETTINGS.currencyCode),
    timezone: String(row.timezone || DEFAULT_APP_SETTINGS.timezone),
    languageCode: row.language_code === 'en' ? 'en' : 'ar',
    direction: row.direction === 'ltr' ? 'ltr' : 'rtl',
    dateLocale: String(row.date_locale || DEFAULT_APP_SETTINGS.dateLocale),
  };
}

function mapTeamRow(row: Record<string, unknown>): Team {
  return {
    id: String(row.id),
    name: String(row.name || ''),
    description: String(row.description || ''),
    leaderId: String(row.leader_id || ''),
    createdAt: String(row.created_at || ''),
  };
}

function mapTaskRow(row: Record<string, unknown>): TaskItem {
  return {
    id: String(row.id),
    title: String(row.title || ''),
    description: String(row.description || ''),
    scope: row.scope as TaskScope,
    targetTeamId: (row.target_team_id as string | null) ?? null,
    targetUserId: (row.target_user_id as string | null) ?? null,
    category: row.category as TaskCategory,
    points: Number(row.points ?? 10),
    scheduledDate: (row.scheduled_date as string | null) ?? null,
    isRecurringDaily: Boolean(row.is_recurring_daily),
    active: Boolean(row.active),
    createdBy: String(row.created_by || ''),
    createdAt: String(row.created_at || ''),
  };
}

function mapCompletionRow(row: Record<string, unknown>): TaskCompletion {
  return {
    id: String(row.id),
    taskId: String(row.task_id),
    userId: String(row.user_id),
    dateKey: String(row.date_key),
    pointsEarned: Number(row.points_earned ?? 0),
    note: String(row.note || ''),
    completedAt: String(row.completed_at || ''),
  };
}

function mapAchievementRow(row: Record<string, unknown>): AchievementRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    achievementTypeId: (row.achievement_type_id as string | null) ?? null,
    title: String(row.title || ''),
    category: row.category as AchievementRecord['category'],
    points: Number(row.points ?? 0),
    note: String(row.note || ''),
    dateKey: String(row.date_key),
    source: row.source as AchievementRecord['source'],
    createdAt: String(row.created_at || ''),
  };
}

export async function fetchAppSettings(): Promise<AppSettings> {
  if (!supabase) return { ...DEFAULT_APP_SETTINGS };
  try {
    const { data, error } = await supabase.rpc('get_app_settings');
    if (error || !data) return { ...DEFAULT_APP_SETTINGS };
    const row = Array.isArray(data) ? data[0] : data;
    return mapAppSettingsRow((row as Record<string, unknown>) || null);
  } catch {
    return { ...DEFAULT_APP_SETTINGS };
  }
}

export async function fetchPublicTeamOptions(): Promise<TeamOption[]> {
  const client = requireClient();
  const { data, error } = await client
    .from('public_team_options')
    .select('id, name')
    .order('name');
  if (error) return [];
  return (data || []).map((r) => ({ id: String(r.id), name: String(r.name) }));
}

export async function fetchOwnProfile(userId: string): Promise<UserProfile | null> {
  const client = requireClient();
  const { data, error } = await client
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .maybeSingle();
  if (error || !data) return null;
  return mapProfileRow(data as Record<string, unknown>);
}

export async function fetchWorkspaceDatabase(currentUser: UserProfile): Promise<AppDatabase> {
  const client = requireClient();

  const [
    profilesRes,
    teamsRes,
    typesRes,
    tasksRes,
    completionsRes,
    achievementsRes,
    notificationsRes,
    readsRes,
    auditRes,
    settingsRes,
  ] = await Promise.all([
    currentUser.role === 'leader'
      ? client.from('leader_team_profiles').select('*').order('created_at', { ascending: true })
      : client.from('profiles').select('*').order('created_at', { ascending: true }),
    client.from('teams').select('*').order('created_at', { ascending: true }),
    client.from('achievement_types').select('*').eq('active', true).order('points', { ascending: true }),
    client.from('tasks').select('*').order('created_at', { ascending: false }),
    client.from('task_completions').select('*').order('completed_at', { ascending: false }).limit(2000),
    client.from('achievements').select('*').order('created_at', { ascending: false }).limit(2000),
    client.from('notifications').select('*').order('created_at', { ascending: false }).limit(200),
    client.from('notification_reads').select('notification_id, user_id').eq('user_id', currentUser.id),
    currentUser.role === 'admin'
      ? client.from('admin_audit_logs').select('*').order('created_at', { ascending: false }).limit(100)
      : Promise.resolve({ data: [], error: null }),
    client.from('app_settings').select('*').eq('id', 'default').maybeSingle(),
  ]);

  const queryError =
    profilesRes.error ||
    teamsRes.error ||
    typesRes.error ||
    tasksRes.error ||
    completionsRes.error ||
    achievementsRes.error ||
    notificationsRes.error ||
    readsRes.error ||
    auditRes.error;
  if (queryError) {
    throw new Error(queryError.message);
  }

  const readMap = new Map<string, string[]>();
  (readsRes.data || []).forEach((r: Record<string, unknown>) => {
    const nid = String(r.notification_id);
    const arr = readMap.get(nid) || [];
    arr.push(String(r.user_id));
    readMap.set(nid, arr);
  });

  const notifications: NotificationItem[] = (notificationsRes.data || []).map(
    (r: Record<string, unknown>) => ({
      id: String(r.id),
      title: String(r.title || ''),
      message: String(r.message || ''),
      type: r.type as NotificationType,
      targetScope: r.target_scope as NotificationItem['targetScope'],
      targetTeamId: (r.target_team_id as string | null) ?? null,
      targetUserId: (r.target_user_id as string | null) ?? null,
      senderId: String(r.sender_id || ''),
      senderName: String(r.sender_name || ''),
      readBy: readMap.get(String(r.id)) || [],
      createdAt: String(r.created_at || ''),
    })
  );

  const auditLogs: AuditLogEntry[] = (auditRes.data || []).map((r: Record<string, unknown>) => ({
    id: Number(r.id),
    actorId: (r.actor_id as string | null) ?? null,
    actorName: String(r.actor_name || ''),
    actionType: String(r.action_type || ''),
    targetTable: String(r.target_table || ''),
    targetId: String(r.target_id || ''),
    summary: String(r.summary || ''),
    createdAt: String(r.created_at || ''),
  }));

  const achievementTypes: AchievementType[] = (typesRes.data || []).map(
    (r: Record<string, unknown>) => ({
      id: String(r.id),
      title: String(r.title || ''),
      description: String(r.description || ''),
      points: Number(r.points ?? 10),
      active: Boolean(r.active),
    })
  );

  return {
    version: 2,
    settings: settingsRes.error
      ? { ...DEFAULT_APP_SETTINGS }
      : mapAppSettingsRow((settingsRes.data as Record<string, unknown> | null) || null),
    users: (profilesRes.data || []).map((r) => mapProfileRow(r as Record<string, unknown>)),
    teams: (teamsRes.data || []).map((r) => mapTeamRow(r as Record<string, unknown>)),
    achievementTypes,
    tasks: (tasksRes.data || []).map((r) => mapTaskRow(r as Record<string, unknown>)),
    completions: (completionsRes.data || []).map((r) => mapCompletionRow(r as Record<string, unknown>)),
    achievements: (achievementsRes.data || []).map((r) => mapAchievementRow(r as Record<string, unknown>)),
    notifications,
    auditLogs,
  };
}

export async function updateAppSettingsInSupabase(
  settings: AppSettings,
  updatedBy: string
): Promise<AppSettings> {
  const client = requireClient();
  const { data, error } = await client
    .from('app_settings')
    .update({
      app_name: settings.appName.trim(),
      team_name: settings.teamName.trim(),
      team_leader_name: settings.teamLeaderName.trim(),
      country_name: settings.countryName.trim(),
      country_code: settings.countryCode.trim().toUpperCase(),
      currency_name: settings.currencyName.trim(),
      currency_code: settings.currencyCode.trim().toUpperCase(),
      timezone: settings.timezone.trim(),
      language_code: settings.languageCode,
      direction: settings.direction,
      date_locale: settings.dateLocale.trim(),
      updated_by: updatedBy,
    })
    .eq('id', 'default')
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  return mapAppSettingsRow(data as Record<string, unknown>);
}

export async function toggleTaskCompletionInSupabase(
  userId: string,
  task: TaskItem,
  dateKey: string,
  note: string,
  existingCompletionId?: string
): Promise<void> {
  const client = requireClient();
  if (existingCompletionId) {
    const { error } = await client.rpc('undo_my_today_task_completion', {
      p_task_id: task.id,
      p_date_key: dateKey,
    });
    if (error) throw new Error(error.message);
    return;
  }

  // Server trigger computes points_earned and creates synced achievement automatically
  const { error } = await client.from('task_completions').insert({
    id: createId('comp'),
    task_id: task.id,
    user_id: userId,
    date_key: dateKey,
    points_earned: 0,
    note: note.trim(),
  });
  if (error) throw new Error(error.message);
}

export async function addManualAchievementInSupabase(
  userId: string,
  achievementTypeId: string,
  title: string,
  note: string
): Promise<void> {
  const client = requireClient();
  // Server trigger assigns points exclusively from achievement_types catalog
  const { error } = await client.from('achievements').insert({
    id: createId('ach'),
    user_id: userId,
    achievement_type_id: achievementTypeId,
    title: title.trim(),
    category: 'milestone',
    points: 0,
    note: note.trim(),
    date_key: getTodayKey(),
    source: 'manual',
  });
  if (error) throw new Error(error.message);
}

export async function updatePersonalGoalsInSupabase(
  userId: string,
  goals: PersonalGoals
): Promise<void> {
  const client = requireClient();
  const { error } = await client
    .from('profiles')
    .update({
      daily_outreach: goals.dailyOutreach,
      daily_follow_ups: goals.dailyFollowUps,
      weekly_presentations: goals.weeklyPresentations,
      monthly_new_members: goals.monthlyNewMembers,
    })
    .eq('id', userId);
  if (error) throw new Error(error.message);
}

export async function createTaskInSupabase(payload: {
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
}): Promise<void> {
  const client = requireClient();
  const { error } = await client.from('tasks').insert({
    id: createId('task'),
    title: payload.title.trim(),
    description: payload.description.trim(),
    scope: payload.scope,
    target_team_id: payload.scope === 'team' ? payload.targetTeamId || null : null,
    target_user_id: payload.scope === 'member' ? payload.targetUserId || null : null,
    category: payload.category,
    points: Math.max(5, Math.min(200, Number.isFinite(payload.points) ? Math.round(payload.points) : 15)),
    scheduled_date: payload.isRecurringDaily ? null : payload.scheduledDate || getTodayKey(),
    is_recurring_daily: payload.isRecurringDaily,
    active: true,
    created_by: payload.createdBy,
  });
  if (error) throw new Error(error.message);
}

export async function toggleTaskActiveInSupabase(taskId: string, nextActive: boolean): Promise<void> {
  const client = requireClient();
  const { error } = await client.from('tasks').update({ active: nextActive }).eq('id', taskId);
  if (error) throw new Error(error.message);
}

export async function deleteTaskInSupabase(taskId: string): Promise<void> {
  const client = requireClient();
  const { error } = await client.from('tasks').delete().eq('id', taskId);
  if (error) throw new Error(error.message);
}

export async function createNotificationInSupabase(payload: {
  title: string;
  message: string;
  type: NotificationType;
  targetScope: 'all' | 'team' | 'user';
  targetTeamId?: string | null;
  targetUserId?: string | null;
  senderId: string;
  senderName: string;
}): Promise<void> {
  const client = requireClient();
  const { error } = await client.from('notifications').insert({
    id: createId('notif'),
    title: payload.title.trim(),
    message: payload.message.trim(),
    type: payload.type,
    target_scope: payload.targetScope,
    target_team_id: payload.targetScope === 'team' ? payload.targetTeamId || null : null,
    target_user_id: payload.targetScope === 'user' ? payload.targetUserId || null : null,
    sender_id: payload.senderId,
    sender_name: payload.senderName,
  });
  if (error) throw new Error(error.message);
}

export async function markNotificationReadInSupabase(
  notificationId: string,
  userId: string
): Promise<void> {
  const client = requireClient();
  const { error } = await client
    .from('notification_reads')
    .upsert({ notification_id: notificationId, user_id: userId }, { onConflict: 'notification_id,user_id' });
  if (error) throw new Error(error.message);
}

export async function markAllNotificationsReadInSupabase(
  notificationIds: string[],
  userId: string
): Promise<void> {
  if (notificationIds.length === 0) return;
  const client = requireClient();
  const rows = notificationIds.map((nid) => ({ notification_id: nid, user_id: userId }));
  const { error } = await client
    .from('notification_reads')
    .upsert(rows, { onConflict: 'notification_id,user_id' });
  if (error) throw new Error(error.message);
}

export async function updateUserProfileInSupabase(
  userId: string,
  updates: {
    role?: UserRole;
    teamId?: string | null;
    active?: boolean;
    approvalStatus?: UserProfile['approvalStatus'];
    leadershipNominated?: boolean;
  }
): Promise<void> {
  const client = requireClient();
  const payload: Record<string, unknown> = {};
  if (updates.role !== undefined) payload.role = updates.role;
  if (updates.teamId !== undefined) payload.team_id = updates.teamId;
  if (updates.active !== undefined) payload.active = updates.active;
  if (updates.approvalStatus !== undefined) payload.approval_status = updates.approvalStatus;
  if (updates.leadershipNominated !== undefined) {
    payload.leadership_nominated = updates.leadershipNominated;
  }

  const { data: updatedProfile, error } = await client
    .from('profiles')
    .update(payload)
    .eq('id', userId)
    .select('id, role, team_id, active, approval_status')
    .single();
  if (error) throw new Error(error.message);

  if (
    updatedProfile &&
    updatedProfile.role === 'leader' &&
    updatedProfile.team_id &&
    updatedProfile.active &&
    updatedProfile.approval_status === 'approved' &&
    (updates.role === 'leader' || updates.teamId !== undefined || updates.active !== undefined || updates.approvalStatus !== undefined)
  ) {
    const { error: teamError } = await client
      .from('teams')
      .update({ leader_id: userId })
      .eq('id', updatedProfile.team_id);
    if (teamError) throw new Error(teamError.message);
  }
}

export async function nominateTeamMemberInSupabase(
  userId: string,
  nominated: boolean
): Promise<void> {
  const client = requireClient();
  const { error } = await client.rpc('leader_toggle_nomination', {
    p_target_user_id: userId,
    p_nominated: nominated,
  });
  if (error) throw new Error(error.message);
}

export async function createTeamInSupabase(
  name: string,
  description: string,
  leaderId: string
): Promise<void> {
  const client = requireClient();
  const teamId = createId('team');
  const { error } = await client.from('teams').insert({
    id: teamId,
    name: name.trim(),
    description: description.trim(),
    leader_id: null,
  });
  if (error) throw new Error(error.message);

  if (leaderId) {
    const { error: leaderError } = await client
      .from('profiles')
      .update({ team_id: teamId, role: 'leader', approval_status: 'approved', active: true })
      .eq('id', leaderId);
    if (leaderError) throw new Error(leaderError.message);

    const { error: assignError } = await client
      .from('teams')
      .update({ leader_id: leaderId })
      .eq('id', teamId);
    if (assignError) throw new Error(assignError.message);
  }
}

export async function claimLegacySnapshotInSupabase(): Promise<{
  claimed: boolean;
  completions: number;
  achievements: number;
}> {
  const client = requireClient();
  const { data, error } = await client.rpc('claim_my_legacy_snapshot');
  if (error) throw new Error(error.message);
  return data as { claimed: boolean; completions: number; achievements: number };
}

export async function importMyPersonalBackupInSupabase(
  bundle: SafeBackupBundle
): Promise<{ imported_completions: number; imported_achievements: number }> {
  const client = requireClient();
  const { data, error } = await client.rpc('import_my_personal_backup', {
    p_backup: bundle,
  });
  if (error) throw new Error(error.message);
  return data as { imported_completions: number; imported_achievements: number };
}

export async function restoreFullBackupInSupabase(
  bundle: SafeBackupBundle
): Promise<{
  teams: number;
  tasks: number;
  completions: number;
  achievements: number;
  staged_snapshots: number;
}> {
  const client = requireClient();
  const { data, error } = await client.rpc('restore_full_backup', {
    p_backup: bundle,
  });
  if (error) throw new Error(error.message);
  return data as {
    teams: number;
    tasks: number;
    completions: number;
    achievements: number;
    staged_snapshots: number;
  };
}
