import { createHash, timingSafeEqual } from 'node:crypto';

export const ZALO_ZONE = 'Asia/Ho_Chi_Minh';
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const ACTIVE_TASK_STATES = ['TODO', 'IN_PROGRESS', 'IN_REVIEW'] as const;

export const ZALO_TITLES = {
  TASK_ASSIGNED: 'Được giao nhiệm vụ',
  TASK_UPDATED: 'Cập nhật nhiệm vụ',
  ACTIVE_TASK_ASSIGNED: 'Được bổ sung vào nhiệm vụ đang thực hiện',
  TEAM_INVITED: 'Được giao nhiệm vụ phối hợp',
  ASSIGNEE_CHANGED: 'Thay đổi người thực hiện',
  SUBMISSION_RECEIVED: 'Đã nộp kết quả',
  SUBMISSION_RETURNED: 'Kết quả bị trả lại',
  DUE_TODAY: 'Nhiệm vụ đến hạn hôm nay',
  OVERDUE: 'Nhiệm vụ quá hạn',
  ANNOUNCEMENT: 'Thông báo chung',
} as const;

export type ZaloKind = keyof typeof ZALO_TITLES;

export const IMPORTANT_KINDS = new Set<ZaloKind>([
  'TASK_ASSIGNED',
  'ACTIVE_TASK_ASSIGNED',
  'ASSIGNEE_CHANGED',
  'TEAM_INVITED',
  'SUBMISSION_RECEIVED',
  'SUBMISSION_RETURNED',
  'DUE_TODAY',
  'OVERDUE',
]);

export const EVENT_KINDS = [
  'TASK_ASSIGNED',
  'TASK_UPDATED',
  'TEAM_INVITED',
  'SUBMISSION_RECEIVED',
  'SUBMISSION_RETURNED',
] as const satisfies readonly ZaloKind[];
export const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
export const DEFAULT_PREFS = {
  reminderTime: '08:00',
  quietFrom: '22:00',
  quietTo: '07:00',
  weekends: false,
  groupUpdates: true,
  importantOnly: false,
  allowUrgent: false,
};

export function objectOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function preferences(value: unknown) {
  const raw = objectOf(value);
  const time = (key: 'reminderTime' | 'quietFrom' | 'quietTo') => {
    const v = raw[key];
    return typeof v === 'string' && TIME_PATTERN.test(v)
      ? v
      : DEFAULT_PREFS[key];
  };
  const types = objectOf(raw.types);
  return {
    reminderTime: time('reminderTime'),
    quietFrom: time('quietFrom'),
    quietTo: time('quietTo'),
    weekends: raw.weekends === true,
    groupUpdates: raw.groupUpdates !== false,
    importantOnly: raw.importantOnly === true,
    allowUrgent: raw.allowUrgent === true,
    types: Object.fromEntries(
      Object.keys(ZALO_TITLES).map((kind) => [
        kind,
        typeof types[kind] === 'boolean'
          ? types[kind]
          : true,
      ]),
    ) as Record<ZaloKind, boolean>,
  };
}

export function localClock(now: Date) {
  // Vietnam uses UTC+07 year-round. Use ISO arithmetic to preserve calendar boundaries.
  const local = new Date(now.getTime() + 7 * HOUR);
  return {
    day: local.toISOString().slice(0, 10),
    time: local.toISOString().slice(11, 16),
    weekday: local.getUTCDay(),
  };
}

export function localTime(day: string, time = '00:00'): Date {
  return new Date(`${day}T${time}:00+07:00`);
}

export function nextAllowed(
  now: Date,
  prefs: ReturnType<typeof preferences>,
): Date {
  const { day, time, weekday } = localClock(now);
  const { quietFrom, quietTo } = prefs;
  if (!prefs.weekends && (weekday === 0 || weekday === 6)) {
    const monday = localClock(
      new Date(now.getTime() + (weekday === 0 ? 1 : 2) * DAY),
    ).day;
    return nextAllowed(localTime(monday), prefs);
  }
  if (quietFrom === quietTo) return now;
  if (
    quietFrom < quietTo
      ? time >= quietFrom && time < quietTo
      : time >= quietFrom || time < quietTo
  ) {
    const endDay =
      quietFrom > quietTo && time >= quietFrom
        ? localClock(new Date(now.getTime() + DAY)).day
        : day;
    return nextAllowed(localTime(endDay, quietTo), prefs);
  }
  return now;
}

export function secretMatches(
  provided: string | undefined,
  expected: string,
): boolean {
  if (
    !provided ||
    expected.length < 8 ||
    expected.length > 256 ||
    provided.length > 256
  )
    return false;
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(provided), digest(expected));
}

export function privateText(update: unknown) {
  const payload = objectOf(update);
  if (payload.event_name !== 'message.text.received') return null;
  const message = objectOf(payload.message);
  const chat = objectOf(message.chat);
  const sender = objectOf(message.from);
  const { message_id: id, text, date } = message;
  const chatId = chat.id;
  if (
    chat.chat_type !== 'PRIVATE' ||
    sender.is_bot !== false ||
    typeof id !== 'string' ||
    !id ||
    id.length > 128 ||
    typeof chatId !== 'string' ||
    !chatId ||
    chatId.length > 128 ||
    typeof text !== 'string' ||
    text.length > 2000 ||
    typeof date !== 'number' ||
    !Number.isFinite(date)
  )
    return null;
  return { id, text: text.trim(), date, chatId };
}

export function renderZalo(
  template: string,
  variables: Record<string, string>,
): string {
  return template
    .replace(/\{([a-z_]+)\}/g, (_match, key: string) => variables[key] ?? '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function limitedMessage(text: string, url = ''): string {
  const tail = url ? `\n\n${url}` : '';
  const max = 2000 - tail.length;
  if (text.length <= max) return text + tail;
  const shortened = text
    .slice(0, max - 1)
    .replace(/[\uD800-\uDBFF]$/, '')
    .trimEnd();
  return shortened + '…' + tail;
}
