const DEFAULT_TIMEZONE = 'Asia/Aden';
const DEFAULT_LOCALE = 'ar-YE';

let runtimeTimeZone = DEFAULT_TIMEZONE;
let runtimeDateLocale = DEFAULT_LOCALE;

export function isValidTimeZone(timeZone: string): boolean {
  const trimmed = timeZone?.trim();
  if (!trimmed) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

export function resolveSafeTimeZone(timeZone?: string | null): string {
  if (timeZone && isValidTimeZone(timeZone)) {
    return timeZone.trim();
  }
  return isValidTimeZone(runtimeTimeZone) ? runtimeTimeZone : DEFAULT_TIMEZONE;
}

export function setRuntimeDateConfig(config: {
  timezone?: string | null;
  dateLocale?: string | null;
}): void {
  if (config.timezone && isValidTimeZone(config.timezone)) {
    runtimeTimeZone = config.timezone.trim();
  } else if (!config.timezone) {
    runtimeTimeZone = DEFAULT_TIMEZONE;
  }
  if (config.dateLocale && config.dateLocale.trim()) {
    runtimeDateLocale = config.dateLocale.trim();
  }
}

export function getRuntimeDateConfig(): { timezone: string; dateLocale: string } {
  return {
    timezone: runtimeTimeZone,
    dateLocale: runtimeDateLocale,
  };
}

export function toDateKey(date: Date, timeZone?: string | null): string {
  const tz = resolveSafeTimeZone(timeZone);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    calendar: 'gregory',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const year = parts.find((p) => p.type === 'year')?.value || '1970';
  const month = parts.find((p) => p.type === 'month')?.value || '01';
  const day = parts.find((p) => p.type === 'day')?.value || '01';
  return `${year}-${month}-${day}`;
}

export function getTodayKey(timeZone?: string | null): string {
  return toDateKey(new Date(), timeZone);
}

export function getOffsetDateKey(daysOffset: number, timeZone?: string | null): string {
  const todayKey = getTodayKey(timeZone);
  const [y, m, d] = todayKey.split('-').map(Number);
  const utc = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + daysOffset, 12, 0, 0));
  const year = utc.getUTCFullYear();
  const month = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const day = String(utc.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getLastNDaysKeys(n: number, timeZone?: string | null): string[] {
  const keys: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    keys.push(getOffsetDateKey(-i, timeZone));
  }
  return keys;
}

export function formatArabicDate(
  dateOrKey: string,
  timeZone?: string | null,
  locale?: string | null
): string {
  if (!dateOrKey) return '';
  const isDateKey = /^\d{4}-\d{2}-\d{2}$/.test(dateOrKey);
  const date = isDateKey ? new Date(`${dateOrKey}T12:00:00Z`) : new Date(dateOrKey);
  if (Number.isNaN(date.getTime())) return dateOrKey;
  const tz = isDateKey ? 'UTC' : resolveSafeTimeZone(timeZone);
  return new Intl.DateTimeFormat(locale || runtimeDateLocale || DEFAULT_LOCALE, {
    timeZone: tz,
    calendar: 'gregory',
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(date);
}

export function formatShortArabicDate(
  dateOrKey: string,
  timeZone?: string | null,
  locale?: string | null
): string {
  if (!dateOrKey) return '';
  const isDateKey = /^\d{4}-\d{2}-\d{2}$/.test(dateOrKey);
  const date = isDateKey ? new Date(`${dateOrKey}T12:00:00Z`) : new Date(dateOrKey);
  if (Number.isNaN(date.getTime())) return dateOrKey;
  const tz = isDateKey ? 'UTC' : resolveSafeTimeZone(timeZone);
  return new Intl.DateTimeFormat(locale || runtimeDateLocale || DEFAULT_LOCALE, {
    timeZone: tz,
    calendar: 'gregory',
    month: 'short',
    day: 'numeric',
  }).format(date);
}

export function formatArabicTime(
  isoString: string,
  timeZone?: string | null,
  locale?: string | null
): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(locale || runtimeDateLocale || DEFAULT_LOCALE, {
    timeZone: resolveSafeTimeZone(timeZone),
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function getGreetingByHour(timeZone?: string | null): string {
  const tz = resolveSafeTimeZone(timeZone);
  const hourStr = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hour: '2-digit',
    hourCycle: 'h23',
  }).format(new Date());
  const hour = Number(hourStr);
  if (hour < 12) return 'صباح الإنجاز والهمّة';
  if (hour < 17) return 'مساء النشاط والأثر';
  return 'مساء الطموح والاستمرارية';
}
