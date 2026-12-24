import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award,
  BarChart3,
  Bell,
  Home,
  LogOut,
  Menu,
  Settings2,
  Users,
  X,
} from 'lucide-react';
import {
  AppDatabase,
  AppSection,
  AppSettings,
  ApprovalStatus,
  NotificationType,
  PersonalGoals,
  TaskCategory,
  TaskItem,
  TaskScope,
  TeamOption,
  UserProfile,
  UserRole,
} from './types/domain';
import { DEFAULT_APP_SETTINGS } from './config/defaults';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import {
  DEFAULT_ACHIEVEMENT_TYPES,
  addManualAchievementInDb,
  createNotificationInDb,
  createTaskInDb,
  createTeamInDb,
  createUserInDb,
  deleteTaskInDb,
  getSavedSessionUserId,
  loadDatabase,
  markAllNotificationsReadInDb,
  markNotificationReadInDb,
  resetDatabaseToDemo,
  saveDatabase,
  setSavedSessionUserId,
  toggleTaskActiveInDb,
  toggleTaskCompletionInDb,
  updateAppSettingsInDb,
  updatePersonalGoalsInDb,
  updateUserRoleOrTeamInDb,
} from './services/store';
import {
  addManualAchievementInSupabase,
  claimLegacySnapshotInSupabase,
  createNotificationInSupabase,
  createTaskInSupabase,
  createTeamInSupabase,
  deleteTaskInSupabase,
  fetchAppSettings,
  fetchOwnProfile,
  fetchPublicTeamOptions,
  fetchWorkspaceDatabase,
  importMyPersonalBackupInSupabase,
  markAllNotificationsReadInSupabase,
  markNotificationReadInSupabase,
  nominateTeamMemberInSupabase,
  restoreFullBackupInSupabase,
  toggleTaskActiveInSupabase,
  toggleTaskCompletionInSupabase,
  updateAppSettingsInSupabase,
  updatePersonalGoalsInSupabase,
  updateUserProfileInSupabase,
} from './services/repository';
import {
  SafeBackupBundle,
  buildSafeBackupBundle,
  triggerJsonDownload,
} from './services/backupAndMigration';
import {
  getVisibleAchievements,
  getVisibleCompletions,
  getVisibleNotifications,
  getVisibleTasksForViewer,
  getVisibleTeams,
  getVisibleUsers,
} from './services/privacyGuard';
import { ROLE_LABELS, computeUserMetrics } from './services/badges';
import { getTodayKey, setRuntimeDateConfig } from './utils/date';
import { BrandEmblem } from './components/BadgeArt';
import { AuthScreen } from './components/AuthScreen';
import { PendingApprovalScreen } from './components/PendingApprovalScreen';
import { HomeDashboard } from './components/HomeDashboard';
import { MemberDashboard } from './components/MemberDashboard';
import { LeaderDashboard } from './components/LeaderDashboard';
import { AdminDashboard } from './components/AdminDashboard';
import { ReportsDashboard } from './components/ReportsDashboard';
import { NotificationsView } from './components/NotificationsView';

const SECTION_TITLES: Record<AppSection, string> = {
  home: 'الرئيسية ومهام اليوم',
  member: 'لوحتي وسجل الإنجازات',
  leader: 'لوحة قائد الفريق',
  admin: 'لوحة مدير النظام',
  reports: 'التقارير الدورية',
  notifications: 'الإشعارات والتوجيهات',
};

export default function App() {
  const [db, setDb] = useState<AppDatabase | null>(null);
  const [publicSettings, setPublicSettings] = useState<AppSettings>({ ...DEFAULT_APP_SETTINGS });
  const [localUserId, setLocalUserId] = useState<string | null>(null);
  const [cloudProfile, setCloudProfile] = useState<UserProfile | null>(null);
  const [teamOptions, setTeamOptions] = useState<TeamOption[]>([]);
  const [authReady, setAuthReady] = useState(false);
  const [isPasswordRecoveryMode, setIsPasswordRecoveryMode] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const [activeSection, setActiveSection] = useState<AppSection>('home');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const loadCloudSessionWorkspace = useCallback(async (uid: string) => {
    const profile = await fetchOwnProfile(uid);
    setCloudProfile(profile);
    if (profile && profile.active && profile.approvalStatus === 'approved') {
      try {
        await claimLegacySnapshotInSupabase();
      } catch {
        // Ignore if no snapshot exists or already claimed
      }
      const workspace = await fetchWorkspaceDatabase(profile);
      setDb(workspace);
    } else {
      setDb(null);
    }
  }, []);

  useEffect(() => {
    let mounted = true;

    if (!isSupabaseConfigured || !supabase) {
      void loadDatabase().then((loaded) => {
        if (!mounted) return;
        setDb(loaded);
        setTeamOptions(loaded.teams.map((t) => ({ id: t.id, name: t.name })));
        const savedId = getSavedSessionUserId();
        if (savedId && loaded.users.some((u) => u.id === savedId && u.active)) {
          setLocalUserId(savedId);
        }
        setAuthReady(true);
      });
      return () => {
        mounted = false;
      };
    }

    void fetchPublicTeamOptions().then((opts) => {
      if (mounted) setTeamOptions(opts);
    });
    void fetchAppSettings().then((settings) => {
      if (mounted) setPublicSettings(settings);
    });

    void supabase.auth.getSession().then(async ({ data }) => {
      if (!mounted) return;
      if (data.session?.user) {
        try {
          await loadCloudSessionWorkspace(data.session.user.id);
        } catch (err) {
          if (mounted) {
            setActionError(err instanceof Error ? err.message : 'تعذر تحميل مساحة العمل.');
          }
        }
      }
      if (mounted) setAuthReady(true);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      if (event === 'PASSWORD_RECOVERY') {
        setIsPasswordRecoveryMode(true);
      }
      if (session?.user) {
        void loadCloudSessionWorkspace(session.user.id).catch((err) => {
          if (mounted) {
            setActionError(err instanceof Error ? err.message : 'تعذر تحميل مساحة العمل.');
          }
        });
      } else {
        setCloudProfile(null);
        setDb(null);
      }
    });

    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, [loadCloudSessionWorkspace]);

  const updateLocalDb = (updater: (prev: AppDatabase) => AppDatabase) => {
    setDb((prev) => {
      if (!prev) return prev;
      const next = updater(prev);
      saveDatabase(next);
      return next;
    });
  };

  const refreshCloudWorkspace = useCallback(async () => {
    if (!isSupabaseConfigured || !supabase) return;
    const { data } = await supabase.auth.getUser();
    if (data.user) {
      await loadCloudSessionWorkspace(data.user.id);
    }
  }, [loadCloudSessionWorkspace]);

  const currentUser = useMemo(() => {
    if (isSupabaseConfigured) {
      return cloudProfile;
    }
    if (!db || !localUserId) return null;
    return db.users.find((u) => u.id === localUserId && u.active) || null;
  }, [db, localUserId, cloudProfile]);

  const appSettings = useMemo<AppSettings>(
    () => db?.settings || publicSettings,
    [db?.settings, publicSettings]
  );

  useEffect(() => {
    setRuntimeDateConfig({
      timezone: currentUser?.timezone || appSettings.timezone,
      dateLocale: appSettings.dateLocale,
    });
    document.documentElement.lang = appSettings.languageCode || 'ar';
    document.documentElement.dir = appSettings.direction || 'rtl';
    if (appSettings.appName) {
      document.title = appSettings.appName;
    }
  }, [appSettings, currentUser?.timezone]);

  const userTeam = useMemo(() => {
    if (!db || !currentUser?.teamId) return undefined;
    return db.teams.find((t) => t.id === currentUser.teamId);
  }, [db, currentUser]);

  // Privacy-scoped selectors (backup defense in depth alongside PostgreSQL RLS)
  const visibleUsers = useMemo(
    () => (db && currentUser ? getVisibleUsers(db, currentUser) : []),
    [db, currentUser]
  );
  const visibleTeams = useMemo(
    () => (db && currentUser ? getVisibleTeams(db, currentUser) : []),
    [db, currentUser]
  );
  const visibleTasks = useMemo(
    () => (db && currentUser ? getVisibleTasksForViewer(db, currentUser) : []),
    [db, currentUser]
  );
  const visibleCompletions = useMemo(
    () => (db && currentUser ? getVisibleCompletions(db, currentUser) : []),
    [db, currentUser]
  );
  const visibleAchievements = useMemo(
    () => (db && currentUser ? getVisibleAchievements(db, currentUser) : []),
    [db, currentUser]
  );
  const visibleNotifications = useMemo(
    () => (db && currentUser ? getVisibleNotifications(db, currentUser) : []),
    [db, currentUser]
  );

  const personalMetrics = useMemo(() => {
    if (!currentUser) return null;
    return computeUserMetrics(
      currentUser,
      visibleTasks,
      visibleCompletions.filter((c) => c.userId === currentUser.id),
      visibleAchievements.filter((a) => a.userId === currentUser.id)
    );
  }, [currentUser, visibleTasks, visibleCompletions, visibleAchievements]);

  const unreadNotificationsCount = useMemo(() => {
    if (!currentUser) return 0;
    return visibleNotifications.filter((n) => !n.readBy.includes(currentUser.id)).length;
  }, [visibleNotifications, currentUser]);

  const navItems = useMemo(() => {
    if (!currentUser) return [];
    const items: { id: AppSection; label: string; icon: React.ReactNode }[] = [
      { id: 'home', label: 'الرئيسية', icon: <Home className="w-4 h-4" /> },
      { id: 'member', label: 'لوحتي والإنجازات', icon: <Award className="w-4 h-4" /> },
    ];
    if (currentUser.role === 'leader' || currentUser.role === 'admin') {
      items.push({
        id: 'leader',
        label: 'لوحة قائد الفريق',
        icon: <Users className="w-4 h-4" />,
      });
    }
    if (currentUser.role === 'admin') {
      items.push({
        id: 'admin',
        label: 'لوحة المدير',
        icon: <Settings2 className="w-4 h-4" />,
      });
    }
    items.push(
      { id: 'reports', label: 'التقارير', icon: <BarChart3 className="w-4 h-4" /> },
      { id: 'notifications', label: 'الإشعارات', icon: <Bell className="w-4 h-4" /> }
    );
    return items;
  }, [currentUser]);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F7F9F8] flex items-center justify-center p-6">
        <p className="text-sm text-[#0D3B2E] font-medium">جارٍ تجهيز مساحة العمل...</p>
      </div>
    );
  }

  const handleLocalLoginSuccess = (userId: string) => {
    setSavedSessionUserId(userId);
    setLocalUserId(userId);
    setActiveSection('home');
  };

  const handleLocalRegisterMember = async (payload: {
    name: string;
    email: string;
    password: string;
    teamId: string;
    phone: string;
  }) => {
    if (!db) return { ok: false, error: 'النظام غير جاهز بعد.' };
    const exists = db.users.some(
      (u) => u.email.toLowerCase() === payload.email.trim().toLowerCase()
    );
    if (exists) {
      return { ok: false, error: 'هذا البريد الإلكتروني مسجل مسبقاً.' };
    }
    const isInitialLocalAdmin = !isSupabaseConfigured && db.users.length === 0;
    const nextDb = await createUserInDb(db, {
      name: payload.name,
      email: payload.email,
      password: payload.password,
      role: isInitialLocalAdmin ? 'admin' : 'member',
      teamId: isInitialLocalAdmin ? null : payload.teamId || db.teams[0]?.id || null,
      phone: payload.phone,
    });
    saveDatabase(nextDb);
    setDb(nextDb);
    const created = nextDb.users[nextDb.users.length - 1];
    return { ok: true, userId: created.id };
  };

  const handleLogout = async () => {
    setMobileMenuOpen(false);
    setActionError(null);
    if (isSupabaseConfigured && supabase) {
      await supabase.auth.signOut();
      setCloudProfile(null);
      setDb(null);
      return;
    }
    setSavedSessionUserId(null);
    setLocalUserId(null);
  };

  // Cloud mode: authenticated user waiting for Admin approval
  if (
    isSupabaseConfigured &&
    cloudProfile &&
    (!cloudProfile.active || cloudProfile.approvalStatus !== 'approved')
  ) {
    return (
      <PendingApprovalScreen
        profile={cloudProfile}
        appSettings={appSettings}
        onRefreshStatus={refreshCloudWorkspace}
        onSignOut={handleLogout}
      />
    );
  }

  if (!currentUser || !db || !personalMetrics || isPasswordRecoveryMode) {
    return (
      <AuthScreen
        db={db}
        teamOptions={teamOptions}
        appSettings={appSettings}
        isPasswordRecoveryMode={isPasswordRecoveryMode}
        isLocalBootstrapAdmin={!isSupabaseConfigured && Boolean(db && db.users.length === 0)}
        onClearPasswordRecovery={() => setIsPasswordRecoveryMode(false)}
        onLocalLoginSuccess={handleLocalLoginSuccess}
        onLocalRegisterMember={handleLocalRegisterMember}
      />
    );
  }

  const runCloudMutation = async (fn: () => Promise<void>): Promise<boolean> => {
    setActionError(null);
    try {
      await fn();
      await refreshCloudWorkspace();
      return true;
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'تعذر تنفيذ العملية.');
      return false;
    }
  };

  const handleToggleTask = async (task: TaskItem, note: string): Promise<void> => {
    const today = getTodayKey(currentUser.timezone || appSettings.timezone);
    if (isSupabaseConfigured) {
      const existing = visibleCompletions.find(
        (c) => c.taskId === task.id && c.userId === currentUser.id && c.dateKey === today
      );
      await runCloudMutation(() =>
        toggleTaskCompletionInSupabase(currentUser.id, task, today, note, existing?.id)
      );
      return;
    }
    updateLocalDb((prev) => toggleTaskCompletionInDb(prev, currentUser, task, today, note));
  };

  const handleUpdateSettings = async (
    nextSettings: AppSettings
  ): Promise<{ ok: boolean; error?: string }> => {
    setActionError(null);
    if (isSupabaseConfigured) {
      try {
        const saved = await updateAppSettingsInSupabase(nextSettings, currentUser.id);
        setPublicSettings(saved);
        await refreshCloudWorkspace();
        return { ok: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'تعذر حفظ الإعدادات.';
        setActionError(msg);
        return { ok: false, error: msg };
      }
    }
    try {
      const updated = updateAppSettingsInDb(db, nextSettings);
      saveDatabase(updated);
      setDb(updated);
      if (updated.settings) setPublicSettings(updated.settings);
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر حفظ الإعدادات.';
      return { ok: false, error: msg };
    }
  };

  const handleSaveGoals = async (goals: PersonalGoals): Promise<boolean> => {
    if (isSupabaseConfigured) {
      return runCloudMutation(() => updatePersonalGoalsInSupabase(currentUser.id, goals));
    }
    updateLocalDb((prev) => updatePersonalGoalsInDb(prev, currentUser.id, goals));
    return true;
  };

  const handleAddManualAchievement = async (
    achievementTypeId: string,
    title: string,
    note: string,
    serverPoints: number
  ): Promise<boolean> => {
    if (isSupabaseConfigured) {
      return runCloudMutation(() =>
        addManualAchievementInSupabase(currentUser.id, achievementTypeId, title, note)
      );
    }
    updateLocalDb((prev) =>
      addManualAchievementInDb(prev, currentUser.id, title, note, serverPoints)
    );
    return true;
  };

  const handleCreateTask = async (payload: {
    title: string;
    description: string;
    scope: TaskScope;
    targetTeamId?: string | null;
    targetUserId?: string | null;
    category: TaskCategory;
    points: number;
    scheduledDate?: string | null;
    isRecurringDaily: boolean;
  }): Promise<boolean> => {
    if (isSupabaseConfigured) {
      return runCloudMutation(async () => {
        await createTaskInSupabase({ ...payload, createdBy: currentUser.id });
        if (payload.scope !== 'unified') {
          await createNotificationInSupabase({
            title: 'تمت إضافة مهمة خاصة جديدة',
            message: `${payload.title} (+${payload.points} نقطة)`,
            type: 'task',
            targetScope: payload.scope === 'team' ? 'team' : 'user',
            targetTeamId: payload.targetTeamId || null,
            targetUserId: payload.targetUserId || null,
            senderId: currentUser.id,
            senderName: currentUser.name,
          });
        }
      });
    }
    updateLocalDb((prev) => {
      let next = createTaskInDb(prev, { ...payload, createdBy: currentUser.id });
      if (payload.scope !== 'unified') {
        next = createNotificationInDb(next, {
          title: 'تمت إضافة مهمة خاصة جديدة',
          message: `${payload.title} (+${payload.points} نقطة)`,
          type: 'task',
          targetScope: payload.scope === 'team' ? 'team' : 'user',
          targetTeamId: payload.targetTeamId || null,
          targetUserId: payload.targetUserId || null,
          senderId: currentUser.id,
          senderName: currentUser.name,
        });
      }
      return next;
    });
    return true;
  };

  const handleSendNotification = async (payload: {
    title: string;
    message: string;
    type: NotificationType;
    targetScope: 'all' | 'team' | 'user';
    targetTeamId?: string | null;
    targetUserId?: string | null;
  }): Promise<boolean> => {
    if (isSupabaseConfigured) {
      return runCloudMutation(() =>
        createNotificationInSupabase({
          ...payload,
          senderId: currentUser.id,
          senderName: currentUser.name,
        })
      );
    }
    updateLocalDb((prev) =>
      createNotificationInDb(prev, {
        ...payload,
        senderId: currentUser.id,
        senderName: currentUser.name,
      })
    );
    return true;
  };

  const handleExportPersonalBackup = async () => {
    const personalDb: AppDatabase = {
      version: 2,
      users: [currentUser],
      teams: visibleTeams,
      tasks: visibleTasks,
      completions: visibleCompletions.filter((c) => c.userId === currentUser.id),
      achievements: visibleAchievements.filter((a) => a.userId === currentUser.id),
      notifications: [],
    };
    const bundle = await buildSafeBackupBundle(personalDb);
    triggerJsonDownload(bundle, `basmat-athar-personal-${currentUser.name}`);
  };

  const handleNavigate = (section: AppSection) => {
    if (section === 'admin' && currentUser.role !== 'admin') return;
    if (section === 'leader' && currentUser.role === 'member') return;
    setActiveSection(section);
    setMobileMenuOpen(false);
  };

  const achievementTypes =
    db.achievementTypes && db.achievementTypes.length > 0
      ? db.achievementTypes
      : DEFAULT_ACHIEVEMENT_TYPES;

  const [brandTitle, brandSubtitle] = appSettings.appName.split('|').map((s) => s.trim());

  const SidebarContent = (
    <div className="flex flex-col h-full bg-[#0D3B2E] text-white">
      <div className="p-6 border-b border-white/10 flex items-center justify-between">
        <div className="flex items-center gap-3 min-w-0">
          <BrandEmblem className="w-9 h-9 shrink-0" />
          <div className="min-w-0">
            <span className="block text-base font-bold text-white leading-tight truncate">
              {brandTitle || appSettings.appName}
            </span>
            <span className="block text-[11px] text-[#D8B460] truncate">
              {brandSubtitle || 'رفيق الإنجاز اليومي'}
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden p-1.5 text-white/80 hover:text-white cursor-pointer"
          aria-label="إغلاق القائمة"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 p-4 space-y-1.5 overflow-y-auto" aria-label="القائمة الرئيسية">
        {navItems.map((item) => {
          const isActive = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNavigate(item.id)}
              className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                isActive
                  ? 'bg-[#C59B42] text-[#07221A] font-semibold'
                  : 'text-[#E7F0EC] hover:bg-white/10'
              }`}
            >
              <span className="flex items-center gap-2.5 whitespace-nowrap">
                {item.icon}
                <span>{item.label}</span>
              </span>
              {item.id === 'notifications' && unreadNotificationsCount > 0 && (
                <span
                  className={`text-xs font-mono tabular-nums font-bold ${
                    isActive ? 'text-[#07221A]' : 'text-[#D8B460]'
                  }`}
                >
                  {unreadNotificationsCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-white/10 space-y-3">
        <div className="px-2">
          <p className="text-sm font-semibold text-white truncate">{currentUser.name}</p>
          <p className="text-xs text-[#C7D7D1] truncate">
            {ROLE_LABELS[currentUser.role]} · {userTeam ? userTeam.name : appSettings.teamName}
          </p>
          <p className="text-[11px] text-[#D8B460] truncate mt-0.5">
            {appSettings.teamLeaderName} · {appSettings.countryName} ({appSettings.currencyCode})
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleLogout()}
          className="w-full py-2 px-3 rounded-lg border border-white/15 hover:bg-white/10 text-xs font-medium text-white flex items-center justify-center gap-2 transition-colors cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          <span>تسجيل الخروج</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F7F9F8] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[264px] shrink-0 sticky top-0 h-screen">
        {SidebarContent}
      </aside>

      {/* Mobile Drawer Overlay */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-72 max-w-[82vw] h-full">{SidebarContent}</div>
          <button
            type="button"
            aria-label="إغلاق الخلفية"
            onClick={() => setMobileMenuOpen(false)}
            className="flex-1 bg-black/45 cursor-pointer"
          />
        </div>
      )}

      {/* Main Content Viewport */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="bg-white border-b border-[#E2E8E5] px-4 sm:px-8 py-3.5 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-[#D4DDD9] text-[#0D3B2E] cursor-pointer"
              aria-label="فتح القائمة"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-base sm:text-lg font-bold text-[#0D3B2E] truncate">
              {SECTION_TITLES[activeSection]}
            </h1>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <button
              type="button"
              onClick={() => handleNavigate('notifications')}
              className="relative px-3 py-1.5 rounded-lg border border-[#E2E8E5] hover:border-[#0D3B2E] text-xs font-medium text-[#11241E] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Bell className="w-4 h-4 text-[#0D3B2E]" />
              <span className="hidden sm:inline">التوجيهات</span>
              {unreadNotificationsCount > 0 && (
                <span className="font-mono tabular-nums font-bold text-[#9E7826]">
                  ({unreadNotificationsCount})
                </span>
              )}
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1220px] w-full mx-auto space-y-4">
          {actionError && (
            <div
              role="alert"
              className="px-4 py-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] text-xs flex items-center justify-between gap-3"
            >
              <span>{actionError}</span>
              <button
                type="button"
                onClick={() => setActionError(null)}
                className="font-semibold underline cursor-pointer"
              >
                إغلاق
              </button>
            </div>
          )}

          {activeSection === 'home' && (
            <HomeDashboard
              currentUser={currentUser}
              userTeam={userTeam}
              appSettings={appSettings}
              metrics={personalMetrics}
              visibleTasks={visibleTasks}
              userCompletions={visibleCompletions.filter(
                (c) => c.userId === currentUser.id
              )}
              notifications={visibleNotifications}
              onToggleTask={handleToggleTask}
              onNavigate={handleNavigate}
              onMarkNotificationRead={(id) => {
                if (isSupabaseConfigured) {
                  void runCloudMutation(() =>
                    markNotificationReadInSupabase(id, currentUser.id)
                  );
                } else {
                  updateLocalDb((prev) =>
                    markNotificationReadInDb(prev, id, currentUser.id)
                  );
                }
              }}
            />
          )}

          {activeSection === 'member' && (
            <MemberDashboard
              currentUser={currentUser}
              userTeam={userTeam}
              appSettings={appSettings}
              metrics={personalMetrics}
              achievements={visibleAchievements}
              achievementTypes={achievementTypes}
              isCloudMode={isSupabaseConfigured}
              onSaveGoals={handleSaveGoals}
              onAddManualAchievement={handleAddManualAchievement}
              onExportPersonalBackup={handleExportPersonalBackup}
              onImportPersonalBackup={
                isSupabaseConfigured
                  ? async (bundle: SafeBackupBundle) => {
                      const res = await importMyPersonalBackupInSupabase(bundle);
                      await refreshCloudWorkspace();
                      return res;
                    }
                  : undefined
              }
            />
          )}

          {activeSection === 'leader' &&
            (currentUser.role === 'leader' || currentUser.role === 'admin') && (
              <LeaderDashboard
                currentUser={currentUser}
                appSettings={appSettings}
                visibleTeams={visibleTeams}
                visibleUsers={visibleUsers}
                tasks={visibleTasks}
                completions={visibleCompletions}
                achievements={visibleAchievements}
                onCreateTask={(payload) => handleCreateTask(payload)}
                onSendNotification={(payload) => handleSendNotification(payload)}
                onToggleLeadershipNomination={(userId, nominated) => {
                  if (isSupabaseConfigured) {
                    return runCloudMutation(() =>
                      nominateTeamMemberInSupabase(userId, nominated)
                    );
                  }
                  updateLocalDb((prev) =>
                    updateUserRoleOrTeamInDb(prev, userId, {
                      leadershipNominated: nominated,
                    })
                  );
                }}
              />
            )}

          {activeSection === 'admin' && currentUser.role === 'admin' && (
            <AdminDashboard
              db={db}
              appSettings={appSettings}
              currentUserId={currentUser.id}
              isCloudMode={isSupabaseConfigured}
              onUpdateSettings={handleUpdateSettings}
              onCreateTask={handleCreateTask}
              onToggleTaskActive={(taskId) => {
                if (isSupabaseConfigured) {
                  const target = db.tasks.find((t) => t.id === taskId);
                  if (!target) return;
                  return runCloudMutation(() =>
                    toggleTaskActiveInSupabase(taskId, !target.active)
                  );
                }
                updateLocalDb((prev) => toggleTaskActiveInDb(prev, taskId));
              }}
              onDeleteTask={(taskId) => {
                if (isSupabaseConfigured) {
                  return runCloudMutation(() => deleteTaskInSupabase(taskId));
                }
                updateLocalDb((prev) => deleteTaskInDb(prev, taskId));
              }}
              onCreateLocalUser={
                !isSupabaseConfigured
                  ? async (payload) => {
                      const next = await createUserInDb(db, payload);
                      saveDatabase(next);
                      setDb(next);
                    }
                  : undefined
              }
              onUpdateUser={(
                userId: string,
                updates: {
                  role?: UserRole;
                  teamId?: string | null;
                  active?: boolean;
                  approvalStatus?: ApprovalStatus;
                }
              ) => {
                if (isSupabaseConfigured) {
                  return runCloudMutation(() =>
                    updateUserProfileInSupabase(userId, updates)
                  );
                }
                updateLocalDb((prev) => updateUserRoleOrTeamInDb(prev, userId, updates));
              }}
              onCreateTeam={(name, desc, leaderId) => {
                if (isSupabaseConfigured) {
                  return runCloudMutation(() => createTeamInSupabase(name, desc, leaderId));
                }
                updateLocalDb((prev) => createTeamInDb(prev, name, desc, leaderId));
              }}
              onSendNotification={handleSendNotification}
              onRestoreBackup={
                isSupabaseConfigured
                  ? async (bundle) => {
                      const res = await restoreFullBackupInSupabase(bundle);
                      await refreshCloudWorkspace();
                      return res;
                    }
                  : undefined
              }
              onResetDemoData={
                !isSupabaseConfigured
                  ? async () => {
                      const resetDb = await resetDatabaseToDemo();
                      setDb(resetDb);
                      const firstUserId = resetDb.users[0]?.id ?? null;
                      setSavedSessionUserId(firstUserId);
                      setLocalUserId(firstUserId);
                    }
                  : undefined
              }
            />
          )}

          {activeSection === 'reports' && (
            <ReportsDashboard
              currentUser={currentUser}
              appSettings={appSettings}
              visibleUsers={visibleUsers}
              visibleTeams={visibleTeams}
              tasks={visibleTasks}
              visibleCompletions={visibleCompletions}
              visibleAchievements={visibleAchievements}
            />
          )}

          {activeSection === 'notifications' && (
            <NotificationsView
              currentUser={currentUser}
              appSettings={appSettings}
              notifications={visibleNotifications}
              teams={visibleTeams}
              onMarkRead={(id) => {
                if (isSupabaseConfigured) {
                  void runCloudMutation(() =>
                    markNotificationReadInSupabase(id, currentUser.id)
                  );
                } else {
                  updateLocalDb((prev) =>
                    markNotificationReadInDb(prev, id, currentUser.id)
                  );
                }
              }}
              onMarkAllRead={(ids) => {
                if (isSupabaseConfigured) {
                  void runCloudMutation(() =>
                    markAllNotificationsReadInSupabase(ids, currentUser.id)
                  );
                } else {
                  updateLocalDb((prev) =>
                    markAllNotificationsReadInDb(prev, ids, currentUser.id)
                  );
                }
              }}
            />
          )}
        </main>
      </div>
    </div>
  );
}
