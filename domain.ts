export type UserRole = 'admin' | 'leader' | 'member';

export type ApprovalStatus = 'pending' | 'approved' | 'suspended';

export type TaskScope = 'unified' | 'team' | 'member';

export type TaskCategory = 'sales' | 'followup' | 'training' | 'leadership';

export interface PersonalGoals {
  dailyOutreach: number;
  dailyFollowUps: number;
  weeklyPresentations: number;
  monthlyNewMembers: number;
}

export interface Team {
  id: string;
  name: string;
  description: string;
  leaderId: string;
  createdAt: string;
}

export interface TeamOption {
  id: string;
  name: string;
}

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  passwordHash?: string; // Legacy local-mode field only; never persisted or migrated to Supabase Auth
  role: UserRole;
  teamId: string | null;
  requestedTeamId?: string | null;
  approvalStatus?: ApprovalStatus;
  active: boolean;
  joinedAt: string;
  phone?: string;
  timezone?: string | null;
  personalGoals: PersonalGoals;
  leadershipNominated?: boolean;
}

export interface AppSettings {
  appName: string;
  teamName: string;
  teamLeaderName: string;
  countryName: string;
  countryCode: string;
  currencyName: string;
  currencyCode: string;
  timezone: string;
  languageCode: 'ar' | 'en';
  direction: 'rtl' | 'ltr';
  dateLocale: string;
}

export interface AchievementType {
  id: string;
  title: string;
  description: string;
  points: number;
  active: boolean;
}

export interface TaskItem {
  id: string;
  title: string;
  description: string;
  scope: TaskScope;
  targetTeamId?: string | null;
  targetUserId?: string | null;
  category: TaskCategory;
  points: number;
  scheduledDate?: string | null; // YYYY-MM-DD for one-off or targeted tasks
  isRecurringDaily: boolean;
  active: boolean;
  createdBy: string;
  createdAt: string;
}

export interface TaskCompletion {
  id: string;
  taskId: string;
  userId: string;
  dateKey: string; // YYYY-MM-DD
  pointsEarned: number;
  note: string;
  completedAt: string;
}

export interface AchievementRecord {
  id: string;
  userId: string;
  achievementTypeId?: string | null;
  title: string;
  category: TaskCategory | 'milestone';
  points: number;
  note: string;
  dateKey: string;
  source: 'task' | 'manual' | 'badge' | 'migrated_legacy';
  createdAt: string;
}

export interface BadgeDefinition {
  id: string;
  title: string;
  description: string;
  criterionLabel: string;
  thresholdType: 'total_points' | 'streak_days' | 'completions_count' | 'training_count' | 'leadership_ready';
  thresholdValue: number;
  tier: 'emerald' | 'gold' | 'executive';
}

export type NotificationType = 'directive' | 'task' | 'badge' | 'encouragement';

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  type: NotificationType;
  targetScope: 'all' | 'team' | 'user';
  targetTeamId?: string | null;
  targetUserId?: string | null;
  senderId: string;
  senderName: string;
  readBy: string[];
  createdAt: string;
}

export interface AuditLogEntry {
  id: number;
  actorId: string | null;
  actorName: string;
  actionType: string;
  targetTable: string;
  targetId: string;
  summary: string;
  createdAt: string;
}

export interface AppDatabase {
  version: number;
  users: UserProfile[];
  teams: Team[];
  settings?: AppSettings;
  achievementTypes?: AchievementType[];
  tasks: TaskItem[];
  completions: TaskCompletion[];
  achievements: AchievementRecord[];
  notifications: NotificationItem[];
  auditLogs?: AuditLogEntry[];
}

export type AppSection =
  | 'home'
  | 'member'
  | 'leader'
  | 'admin'
  | 'reports'
  | 'notifications';
