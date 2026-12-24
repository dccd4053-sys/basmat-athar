import React, { useMemo, useState } from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import { AppSettings, NotificationItem, Team, UserProfile } from '../types/domain';
import { DEFAULT_APP_SETTINGS } from '../config/defaults';
import { formatArabicDate, formatArabicTime } from '../utils/date';

interface NotificationsViewProps {
  currentUser: UserProfile;
  appSettings?: AppSettings;
  notifications: NotificationItem[];
  teams: Team[];
  onMarkRead: (notificationId: string) => void;
  onMarkAllRead: (notificationIds: string[]) => void;
}

const TYPE_LABELS: Record<NotificationItem['type'], string> = {
  directive: 'توجيه قيادي',
  task: 'مهمة خاصة',
  badge: 'شارة تحفيزية',
  encouragement: 'رسالة تشجيع',
};

export const NotificationsView: React.FC<NotificationsViewProps> = ({
  currentUser,
  appSettings = DEFAULT_APP_SETTINGS,
  notifications,
  teams,
  onMarkRead,
  onMarkAllRead,
}) => {
  const userTimeZone = currentUser.timezone || appSettings.timezone;
  const [filter, setFilter] = useState<'all' | 'unread' | 'directive' | 'task'>('all');
  const teamMap = useMemo(() => new Map(teams.map((t) => [t.id, t.name])), [teams]);

  const unreadIds = useMemo(
    () =>
      notifications
        .filter((n) => !n.readBy.includes(currentUser.id))
        .map((n) => n.id),
    [notifications, currentUser.id]
  );

  const filtered = useMemo(() => {
    return notifications.filter((n) => {
      if (filter === 'unread') return !n.readBy.includes(currentUser.id);
      if (filter === 'directive') return n.type === 'directive';
      if (filter === 'task') return n.type === 'task';
      return true;
    });
  }, [notifications, filter, currentUser.id]);

  return (
    <section className="bg-white border border-[#E2E8E5] rounded-2xl p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-[#EEF2F0]">
        <div>
          <h2 className="text-xl font-bold text-[#0D3B2E]">مركز الإشعارات والتوجيهات</h2>
          <p className="text-xs text-[#556B63] mt-1">
            التوجيهات الإدارية والقيادية والمهام الخاصة الموجهة لك أو لمجموعتك
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-[#F1F5F3] rounded-lg">
            {(
              [
                ['all', 'الكل'],
                ['unread', `غير مقروءة (${unreadIds.length})`],
                ['directive', 'توجيهات'],
                ['task', 'مهام خاصة'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  filter === key
                    ? 'bg-white text-[#0D3B2E] border border-[#E2E8E5]'
                    : 'text-[#556B63] hover:text-[#0D3B2E]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {unreadIds.length > 0 && (
            <button
              type="button"
              onClick={() => onMarkAllRead(unreadIds)}
              className="px-3.5 py-2 border border-[#D4DDD9] hover:border-[#0D3B2E] text-[#0D3B2E] text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <CheckCheck className="w-4 h-4" />
              <span>تعليم الكل كمقروء</span>
            </button>
          )}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="py-12 text-center space-y-2">
          <Bell className="w-7 h-7 text-[#94A39D] mx-auto" />
          <p className="text-sm font-medium text-[#11241E]">
            لا توجد إشعارات ضمن هذا التصنيف.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-[#EEF2F0]">
          {filtered.map((item) => {
            const isRead = item.readBy.includes(currentUser.id);
            const scopeLabel =
              item.targetScope === 'all'
                ? 'تعميم لجميع الأعضاء'
                : item.targetScope === 'team'
                ? `موجّه لمجموعة ${teamMap.get(item.targetTeamId || '') || ''}`
                : 'موجّه لك شخصياً';

            return (
              <div
                key={item.id}
                className={`py-4 first:pt-1 last:pb-1 flex flex-col sm:flex-row sm:items-start justify-between gap-4 ${
                  isRead ? 'opacity-75' : ''
                }`}
              >
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <h3
                      className={`text-sm font-bold ${
                        isRead ? 'text-[#3D524A]' : 'text-[#0D3B2E]'
                      }`}
                    >
                      {item.title}
                    </h3>
                    {!isRead && (
                      <span className="text-[11px] font-semibold text-[#9E7826]">
                        · جديد
                      </span>
                    )}
                  </div>
                  <p className="text-sm text-[#11241E] leading-relaxed">{item.message}</p>
                  <p className="text-xs text-[#6A7F77]">
                    {TYPE_LABELS[item.type]} · {scopeLabel} · من {item.senderName} ·{' '}
                    {formatArabicDate(item.createdAt, userTimeZone, appSettings.dateLocale)} (
                    {formatArabicTime(item.createdAt, userTimeZone, appSettings.dateLocale)})
                  </p>
                </div>

                {!isRead && (
                  <button
                    type="button"
                    onClick={() => onMarkRead(item.id)}
                    className="px-3 py-1.5 border border-[#D4DDD9] hover:border-[#0D3B2E] text-xs font-medium text-[#0D3B2E] rounded-lg whitespace-nowrap shrink-0 cursor-pointer self-start"
                  >
                    تمت القراءة
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
