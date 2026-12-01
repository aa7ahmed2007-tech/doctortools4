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
    const d = new Date(trimmed);
    return Number.isNaN(d.getTime()) ? null : d;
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
  const parsed = parseFlexibleDate(localValue);
  return (parsed ?? new Date()).getTime();
}

/**
 * Returns the effective chronological timestamp for any entity that has optional `date` and/or `createdAt`.
 */
export function getRecordTimestamp(record: { date?: string; createdAt?: number }): number {
  const parsedDate = parseFlexibleDate(record.date);
  if (parsedDate) return parsedDate.getTime();
  return typeof record.createdAt === 'number' && Number.isFinite(record.createdAt) ? record.createdAt : 0;
}

/**
 * Formats date only in Arabic (Egypt locale).
 */
export function formatArabicDate(value?: unknown, fallback = '-'): string {
  const date = parseFlexibleDate(value);
  if (!date) return fallback;
  return date.toLocaleDateString('ar-EG', {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  });
}

/**
 * Formats time only in Arabic 12-hour format (e.g. `03:45 م`).
 */
export function formatArabicTime(value?: unknown, fallback = ''): string {
  const date = parseFlexibleDate(value);
  if (!date) return fallback;
  return date.toLocaleTimeString('ar-EG', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

/**
 * Formats both date and time cleanly for RTL tables, cards, ledgers, and printouts.
 */
export function formatArabicDateTime(value?: unknown, fallback = '-'): string {
  const date = parseFlexibleDate(value);
  if (!date) return fallback;
  const dateStr = formatArabicDate(date);
  const timeStr = formatArabicTime(date);
  return `${dateStr} • ${timeStr}`;
}
