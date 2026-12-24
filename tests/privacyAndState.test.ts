import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getVisibleAchievements,
  getVisibleCompletions,
  getVisibleNotifications,
  getVisibleTasksForViewer,
  getVisibleTeams,
  getVisibleUsers,
} from '../src/services/privacyGuard';
import { computeUserMetrics, isTaskApplicableForUserOnDate } from '../src/services/badges';
import { buildSafeBackupBundle, parseAndDecryptBackupFile } from '../src/services/backupAndMigration';
import { createTaskInDb, updateAppSettingsInDb, updateUserRoleOrTeamInDb } from '../src/services/store';
import { AppDatabase, UserProfile } from '../src/types/domain';
import { getTodayKey, toDateKey } from '../src/utils/date';
import { DEFAULT_APP_SETTINGS } from '../src/config/defaults';

const makeUser = (overrides: Partial<UserProfile>): UserProfile => ({
  id: 'u_default',
  name: 'عضو افتراضي',
  email: 'user@example.com',
  role: 'member',
  teamId: 'team_bashir',
  approvalStatus: 'approved',
  active: true,
  joinedAt: '2026-01-01',
  phone: '770000000',
  personalGoals: {
    dailyOutreach: 4,
    dailyFollowUps: 3,
    weeklyPresentations: 3,
    monthlyNewMembers: 2,
  },
  ...overrides,
});

function buildFixtureDb(): AppDatabase {
  const today = getTodayKey();
  const admin = makeUser({ id: 'u_admin', name: 'المدير', role: 'admin', teamId: null });
  const leader1 = makeUser({ id: 'u_l1', name: 'بشير العامري', role: 'leader', teamId: 'team_bashir' });
  const member1 = makeUser({ id: 'u_m1', name: 'عضو 1', role: 'member', teamId: 'team_bashir' });
  const member2 = makeUser({ id: 'u_m2', name: 'عضو 2', role: 'member', teamId: 'team_other' });

  return {
    version: 2,
    settings: { ...DEFAULT_APP_SETTINGS },
    teams: [
      { id: 'team_bashir', name: 'فريق بصمة أثر', description: 'الرئيسية', leaderId: 'u_l1', createdAt: today },
      { id: 'team_other', name: 'مجموعة أخرى', description: 'ثانية', leaderId: '', createdAt: today },
    ],
    users: [admin, leader1, member1, member2],
    tasks: [
      {
        id: 't_uni',
        title: 'مهمة موحدة',
        description: '',
        scope: 'unified',
        targetTeamId: null,
        targetUserId: null,
        category: 'sales',
        points: 20,
        scheduledDate: null,
        isRecurringDaily: true,
        active: true,
        createdBy: 'u_admin',
        createdAt: today,
      },
      {
        id: 't_team2',
        title: 'مهمة مجموعة أخرى',
        description: '',
        scope: 'team',
        targetTeamId: 'team_other',
        targetUserId: null,
        category: 'followup',
        points: 25,
        scheduledDate: today,
        isRecurringDaily: false,
        active: true,
        createdBy: 'u_admin',
        createdAt: today,
      },
      {
        id: 't_m1',
        title: 'مهمة عضو 1',
        description: '',
        scope: 'member',
        targetTeamId: null,
        targetUserId: 'u_m1',
        category: 'training',
        points: 15,
        scheduledDate: today,
        isRecurringDaily: false,
        active: true,
        createdBy: 'u_l1',
        createdAt: today,
      },
    ],
    completions: [
      { id: 'c1', taskId: 't_uni', userId: 'u_m1', dateKey: today, pointsEarned: 20, note: '', completedAt: today },
      { id: 'c2', taskId: 't_uni', userId: 'u_m2', dateKey: today, pointsEarned: 20, note: '', completedAt: today },
    ],
    achievements: [
      { id: 'a1', userId: 'u_m1', title: 'إنجاز 1', category: 'sales', points: 20, note: '', dateKey: today, source: 'task', createdAt: today },
      { id: 'a2', userId: 'u_m2', title: 'إنجاز 2', category: 'sales', points: 25, note: '', dateKey: today, source: 'manual', createdAt: today },
    ],
    notifications: [
      { id: 'n_all', title: 'عام', message: 'للجميع', type: 'directive', targetScope: 'all', senderId: 'u_admin', senderName: 'المدير', readBy: [], createdAt: today },
      { id: 'n_t2', title: 'فريق 2', message: 'لفريق 2', type: 'directive', targetScope: 'team', targetTeamId: 'team_other', senderId: 'u_admin', senderName: 'المدير', readBy: [], createdAt: today },
      { id: 'n_m1', title: 'خاص بـ م1', message: 'سري', type: 'directive', targetScope: 'user', targetUserId: 'u_m1', senderId: 'u_admin', senderName: 'المدير', readBy: [], createdAt: today },
    ],
  };
}

test('privacyGuard enforces isolation for member and leader roles', () => {
  const db = buildFixtureDb();
  const leader1 = db.users.find((u) => u.id === 'u_l1')!;
  const member1 = db.users.find((u) => u.id === 'u_m1')!;

  assert.deepEqual(
    getVisibleUsers(db, member1).map((u) => u.id),
    ['u_m1']
  );
  assert.deepEqual(
    getVisibleUsers(db, leader1).map((u) => u.id),
    ['u_l1', 'u_m1']
  );
  assert.deepEqual(
    getVisibleTeams(db, leader1).map((t) => t.id),
    ['team_bashir']
  );
  assert.deepEqual(
    getVisibleTasksForViewer(db, member1).map((t) => t.id),
    ['t_uni', 't_m1']
  );
  assert.deepEqual(
    getVisibleCompletions(db, leader1).map((c) => c.userId),
    ['u_m1']
  );
  assert.deepEqual(
    getVisibleAchievements(db, leader1).map((a) => a.userId),
    ['u_m1']
  );
  assert.deepEqual(
    getVisibleNotifications(db, member1).map((n) => n.id),
    ['n_all', 'n_m1']
  );
});

test('task applicability and server-aligned metrics reject wrong team or target user', () => {
  const db = buildFixtureDb();
  const today = getTodayKey();
  const member1 = db.users.find((u) => u.id === 'u_m1')!;
  const member2 = db.users.find((u) => u.id === 'u_m2')!;
  const team2Task = db.tasks.find((t) => t.id === 't_team2')!;
  const member1Task = db.tasks.find((t) => t.id === 't_m1')!;

  assert.equal(isTaskApplicableForUserOnDate(team2Task, member1, today), false);
  assert.equal(isTaskApplicableForUserOnDate(member1Task, member2, today), false);
  assert.equal(isTaskApplicableForUserOnDate(member1Task, member1, today), true);

  const metrics = computeUserMetrics(member1, db.tasks, db.completions, db.achievements);
  assert.equal(metrics.totalPoints, 20);
  assert.equal(metrics.todayTasksCount, 2);
});

test('updateUserRoleOrTeamInDb clears teams.leaderId on demotion and assigns on promotion', () => {
  let db = buildFixtureDb();
  db = updateUserRoleOrTeamInDb(db, 'u_l1', { role: 'member' });
  assert.equal(db.teams.find((t) => t.id === 'team_bashir')?.leaderId, '');

  db = updateUserRoleOrTeamInDb(db, 'u_m1', { role: 'leader', teamId: 'team_bashir', active: true });
  assert.equal(db.teams.find((t) => t.id === 'team_bashir')?.leaderId, 'u_m1');
});

test('createTaskInDb enforces scope target exclusivity matching tasks_scope_target_check', () => {
  const db = buildFixtureDb();
  const next = createTaskInDb(db, {
    title: 'مهمة فردية',
    description: 'وصف',
    scope: 'member',
    targetTeamId: 'team_bashir',
    targetUserId: 'u_m1',
    category: 'sales',
    points: 15,
    isRecurringDaily: false,
    createdBy: 'u_l1',
  });
  const created = next.tasks[0];
  assert.equal(created.scope, 'member');
  assert.equal(created.targetTeamId, null);
  assert.equal(created.targetUserId, 'u_m1');
});

test('backup bundle strips password hashes and deduplicates task-sourced achievements', async () => {
  const db = buildFixtureDb();
  db.users[0].passwordHash = 'secret_hash_should_never_export';
  const bundle = await buildSafeBackupBundle(db);
  assert.equal('passwordHash' in bundle.users[0], false);
  assert.equal(bundle.achievements.some((a) => a.id === 'a1'), false);
  assert.equal(bundle.achievements.some((a) => a.id === 'a2'), true);

  const reparsed = await parseAndDecryptBackupFile(JSON.stringify(bundle));
  assert.equal(reparsed.users.length, db.users.length);
  assert.equal(reparsed.settings?.teamLeaderName, 'بشير العامري');
  assert.equal(reparsed.settings?.currencyCode, 'YER');
  assert.equal(reparsed.settings?.timezone, 'Asia/Aden');
});

test('toDateKey respects Asia/Aden (UTC+3) across UTC midnight rollover', () => {
  const utcLateNight = new Date('2026-12-17T22:30:00Z');
  assert.equal(toDateKey(utcLateNight, 'UTC'), '2026-12-17');
  assert.equal(toDateKey(utcLateNight, 'Asia/Aden'), '2026-12-18');
});

test('isTaskApplicableForUserOnDate does not backdate non-seed recurring tasks', () => {
  const member1 = makeUser({ id: 'u_m1', teamId: 'team_bashir' });
  const newTask = {
    id: 'task_custom_1',
    title: 'مهمة متكررة جديدة',
    description: '',
    scope: 'unified' as const,
    category: 'sales' as const,
    points: 10,
    isRecurringDaily: true,
    active: true,
    createdBy: 'u_admin',
    createdAt: '2026-12-17T08:00:00Z',
  };
  assert.equal(isTaskApplicableForUserOnDate(newTask, member1, '2026-12-16'), false);
  assert.equal(isTaskApplicableForUserOnDate(newTask, member1, '2026-12-17'), true);
});

test('updateAppSettingsInDb updates identity/currency/timezone and rejects invalid timezone without touching points', () => {
  const db = buildFixtureDb();
  const next = updateAppSettingsInDb(db, {
    currencyCode: 'USD',
    currencyName: 'دولار أمريكي',
    timezone: 'Asia/Riyadh',
    teamLeaderName: 'بشير العامري',
  });
  assert.equal(next.settings?.currencyCode, 'USD');
  assert.equal(next.settings?.timezone, 'Asia/Riyadh');
  assert.equal(next.completions[0].pointsEarned, 20);
  assert.equal(next.achievements[0].points, 20);

  assert.throws(() => updateAppSettingsInDb(db, { timezone: 'Invalid/Zone' }));
});
