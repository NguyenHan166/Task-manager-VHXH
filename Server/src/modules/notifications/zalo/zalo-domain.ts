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
  DUE_TOMORROW: 'Nhắc hạn trước 1 ngày',
  DUE_TODAY: 'Nhiệm vụ đến hạn hôm nay',
  OVERDUE: 'Nhiệm vụ quá hạn',
  ANNOUNCEMENT: 'Thông báo chung',
} as const;

export type ZaloKind = keyof typeof ZALO_TITLES;

export const EVENT_KINDS = [
  'TASK_ASSIGNED',
  'TASK_UPDATED',
  'TEAM_INVITED',
  'SUBMISSION_RECEIVED',
  'SUBMISSION_RETURNED',
] as const satisfies readonly ZaloKind[];

export const ZALO_TASK_EVENT_KINDS = [
  'DETAILS_UPDATED',
  'PRIORITY_CHANGED',
  'STARTED',
  'REOPENED',
  'CANCELLED',
  'COMPLETED',
  'STATUS_CHANGED',
  'ASSIGNEE_CHANGED',
  'TYPE_CHANGED',
] as const;

export function objectOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function receivesZaloKind(savedPreferences: unknown, kind: string) {
  return (
    Object.hasOwn(ZALO_TITLES, kind) &&
    objectOf(objectOf(savedPreferences).types)[kind] !== false
  );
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
