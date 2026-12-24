import { DEFAULT_APP_SETTINGS } from '../config/defaults';
import { AppDatabase } from '../types/domain';
import { getTodayKey } from '../utils/date';
import { DEFAULT_ACHIEVEMENT_TYPES } from '../services/store';

export async function createInitialDatabase(): Promise<AppDatabase> {
  const today = getTodayKey(DEFAULT_APP_SETTINGS.timezone);

  return {
    version: 2,
    settings: { ...DEFAULT_APP_SETTINGS },
    users: [],
    teams: [
      {
        id: 'team_bashir',
        name: 'فريق بصمة أثر',
        description: 'المجموعة الرئيسية بقيادة بشير العامري',
        leaderId: '',
        createdAt: today,
      },
      {
        id: 'team_expansion',
        name: 'مجموعة التوسع الميداني',
        description: 'مجموعة التطوير والنمو الميداني',
        leaderId: '',
        createdAt: today,
      },
    ],
    achievementTypes: DEFAULT_ACHIEVEMENT_TYPES,
    tasks: [
      {
        id: 'task_daily_1',
        title: 'تواصل تعريفي مع 5 عملاء جدد',
        description: 'بناء علاقات جديدة وعرض القيمة الأساسية للمنتجات بأسلوب احترافي ومباشر.',
        scope: 'unified',
        category: 'sales',
        points: 20,
        isRecurringDaily: true,
        active: true,
        createdBy: 'system',
        createdAt: today,
      },
      {
        id: 'task_daily_2',
        title: 'متابعة 3 عملاء مهتمين من الأيام السابقة',
        description: 'الاطمئنان على تجربة العميل والإجابة عن استفساراته وتحديد الخطوة التالية.',
        scope: 'unified',
        category: 'followup',
        points: 15,
        isRecurringDaily: true,
        active: true,
        createdBy: 'system',
        createdAt: today,
      },
      {
        id: 'task_daily_3',
        title: 'تدريب مهاري أو قراءة مركّزة (20 دقيقة)',
        description: 'تطوير مهارات الإقناع، إدارة الاعتراضات، أو معرفة خصائص المنتجات الجديدة.',
        scope: 'unified',
        category: 'training',
        points: 15,
        isRecurringDaily: true,
        active: true,
        createdBy: 'system',
        createdAt: today,
      },
      {
        id: 'task_daily_4',
        title: 'توثيق نتائج اليوم ورفع التقرير المختصر',
        description: 'كتابة خلاصة التحديات والنجاحات اليومية لتعزيز الوعي والمتابعة مع القائد.',
        scope: 'unified',
        category: 'leadership',
        points: 10,
        isRecurringDaily: true,
        active: true,
        createdBy: 'system',
        createdAt: today,
      },
    ],
    completions: [],
    achievements: [],
    notifications: [],
  };
}
