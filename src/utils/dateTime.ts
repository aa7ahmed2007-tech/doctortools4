// Reusable singleton Intl.DateTimeFormat instances (avoids creating C++ ICU formatters on every row render)
const AR_DATE_FORMATTER = new Intl.DateTimeFormat('ar-EG', {
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
});

const AR_TIME_FORMATTER = new Intl.DateTimeFormat('ar-EG', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
});

const MAX_CACHE_SIZE = 4000;
const parsedTimestampCache = new Map<string, number>();
const formattedDateCache = new Map<number, string>();
const formattedTimeCache = new Map<number, string>();
const formattedDateTimeCache = new Map<number, string>();

function parseStringTimestampCached(trimmed: string): number {
  const cached = parsedTimestampCache.get(trimmed);
  if (cached !== undefined) return cached;

  const ts = Date.parse(trimmed);
  if (parsedTimestampCache.size >= MAX_CACHE_SIZE) {
    parsedTimestampCache.clear();
  }
  parsedTimestampCache.set(trimmed, ts);
  return ts;
}

export function parseFlexibleDate(value?: unknown): Date | null {
  if (value === null || value === undefined || value === '') return null;

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return null;
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const ts = parseStringTimestampCached(trimmed);
    return Number.isNaN(ts) ? null : new Date(ts);
  }

  if (typeof value === 'object') {
    const obj = value as { seconds?: number; toDate?: () => Date };
    if (typeof obj.toDate === 'function') {
      const d = obj.toDate();
      return Number.isNaN(d.getTime()) ? null : d;
    }
    if (typeof obj.seconds === 'number') {
      const d = new Date(obj.seconds * 1000);
      return Number.isNaN(d.getTime()) ? null : d;
    }
  }

  return null;
}

export function parseFlexibleTimestamp(value?: unknown): number {
  if (value === null || value === undefined || value === '') return 0;
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : 0;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return 0;
    const ts = parseStringTimestampCached(trimmed);
    return Number.isNaN(ts) ? 0 : ts;
  }
  if (value instanceof Date) {
    const ts = value.getTime();
    return Number.isNaN(ts) ? 0 : ts;
  }
  const d = parseFlexibleDate(value);
  return d ? d.getTime() : 0;
}

/**
 * Formats a Date / ISO string / timestamp into local `YYYY-MM-DDTHH:mm`
 * suitable for `<input type="datetime-local" />` without UTC timezone shifting.
 */
export function toDateTimeLocalValue(value?: unknown): string {
  const date = parseFlexibleDate(value) ?? new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const year = date.getFullYear();
  const month = pad(date.getMonth() + 1);
  const day = pad(date.getDate());
  const hours = pad(date.getHours());
  const minutes = pad(date.getMinutes());
  return `${year}-${month}-${day}T${hours}:${minutes}`;
}

/**
 * Converts a `<input type="datetime-local" />` value (`YYYY-MM-DDTHH:mm`)
 * into a standard ISO-8601 string in UTC. Falls back to current time if empty/invalid.
 */
export function fromDateTimeLocalValue(localValue?: string): string {
  const parsed = parseFlexibleDate(localValue);
  return (parsed ?? new Date()).toISOString();
}

/**
 * Converts a `<input type="datetime-local" />` value into Unix epoch milliseconds.
 */
export function fromDateTimeLocalToTimestamp(localValue?: string): number {
  const ts = parseFlexibleTimestamp(localValue);
  return ts > 0 ? ts : Date.now();
}

/**
 * Returns the effective chronological timestamp for any entity that has optional `date` and/or `createdAt`.
 */
export function getRecordTimestamp(record: { date?: string; createdAt?: number }): number {
  if (record.date) {
    const ts = parseFlexibleTimestamp(record.date);
    if (ts > 0) return ts;
  }
  return typeof record.createdAt === 'number' && Number.isFinite(record.createdAt) ? record.createdAt : 0;
}

/**
 * Formats date only in Arabic (Egypt locale).
 */
export function formatArabicDate(value?: unknown, fallback = '-'): string {
  const ts = parseFlexibleTimestamp(value);
  if (ts <= 0) return fallback;

  const cached = formattedDateCache.get(ts);
  if (cached !== undefined) return cached;

  const formatted = AR_DATE_FORMATTER.format(new Date(ts));
  if (formattedDateCache.size >= MAX_CACHE_SIZE) {
    formattedDateCache.clear();
  }
  formattedDateCache.set(ts, formatted);
  return formatted;
}

/**
 * Formats time only in Arabic 12-hour format (e.g. `03:45 م`).
 */
export function formatArabicTime(value?: unknown, fallback = ''): string {
  const ts = parseFlexibleTimestamp(value);
  if (ts <= 0) return fallback;

  const cached = formattedTimeCache.get(ts);
  if (cached !== undefined) return cached;

  const formatted = AR_TIME_FORMATTER.format(new Date(ts));
  if (formattedTimeCache.size >= MAX_CACHE_SIZE) {
    formattedTimeCache.clear();
  }
  formattedTimeCache.set(ts, formatted);
  return formatted;
}

/**
 * Formats both date and time cleanly for RTL tables, cards, ledgers, and printouts.
 */
export function formatArabicDateTime(value?: unknown, fallback = '-'): string {
  const ts = parseFlexibleTimestamp(value);
  if (ts <= 0) return fallback;

  const cached = formattedDateTimeCache.get(ts);
  if (cached !== undefined) return cached;

  const formatted = `${formatArabicDate(ts)} • ${formatArabicTime(ts)}`;
  if (formattedDateTimeCache.size >= MAX_CACHE_SIZE) {
    formattedDateTimeCache.clear();
  }
  formattedDateTimeCache.set(ts, formatted);
  return formatted;
}
