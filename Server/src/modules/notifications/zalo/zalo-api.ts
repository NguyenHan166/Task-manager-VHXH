import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export type ZaloMethod =
  | 'getMe'
  | 'sendMessage'
  | 'getUpdates'
  | 'setWebhook'
  | 'getWebhookInfo'
  | 'deleteWebhook'
  | 'testWebhook';

export class ZaloApiError extends Error {
  constructor(
    readonly code: string,
    readonly retryable = false,
    readonly retryAfterMs = 0,
  ) {
    super(code);
  }
}

type ProviderResponse = {
  ok?: boolean;
  result?: unknown;
  error_code?: number;
};

export async function callZalo(
  token: string,
  method: ZaloMethod,
  body: Record<string, unknown> = {},
): Promise<unknown> {
  if (!/^\d+:[A-Za-z0-9_-]+$/.test(token)) {
    throw new ZaloApiError('TOKEN_INVALID');
  }
  let response: Response;
  try {
    response = await fetch(
      `https://bot-api.zaloplatforms.com/bot${token}/${method}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(method === 'getUpdates' ? 23_000 : 8_000),
      },
    );
  } catch {
    // A send can have reached Zalo even if the response never arrived.
    throw new ZaloApiError(
      method === 'sendMessage' ? 'SEND_UNCONFIRMED' : 'NETWORK_ERROR',
    );
  }
  const payload = (await response
    .json()
    .catch(() => null)) as ProviderResponse | null;
  if (response.ok && payload?.ok === true) return payload.result;
  if (
    method === 'getWebhookInfo' &&
    response.ok &&
    payload?.ok === false &&
    payload.error_code === 404
  ) {
    return { url: null };
  }
  const status = response.ok ? payload?.error_code : response.status;
  if (method === 'getUpdates' && status === 408) return null;
  if (status === 429) {
    const value = response.headers.get('Retry-After');
    const seconds = value ? Number(value) : NaN;
    const delay = Number.isFinite(seconds)
      ? seconds * 1000
      : Date.parse(value ?? '') - Date.now();
    throw new ZaloApiError('RATE_LIMIT', true, Math.max(0, delay || 0));
  }
  if (status === 401) throw new ZaloApiError('TOKEN_REJECTED');
  if (status === 403 || status === 404) {
    throw new ZaloApiError(
      method === 'sendMessage' ? 'RECIPIENT_UNAVAILABLE' : `ZALO_${status}`,
    );
  }
  if (typeof status === 'number' && status >= 500) {
    throw new ZaloApiError(`ZALO_${status}`, payload?.ok === false);
  }
  if (!payload && method === 'sendMessage')
    throw new ZaloApiError('SEND_UNCONFIRMED');
  throw new ZaloApiError(
    Number.isInteger(status) ? `ZALO_${status}` : 'INVALID_RESPONSE',
  );
}

@Injectable()
export class ZaloApi {
  constructor(private readonly env: ConfigService) {}

  get enabled() {
    return (
      this.env.get('ZALO_BOT_ENABLED') === 'true' &&
      /^\d+:[A-Za-z0-9_-]+$/.test(this.token)
    );
  }

  get token(): string {
    return this.env.get<string>('ZALO_BOT_TOKEN', '').trim();
  }

  get botId(): string {
    return this.token.split(':')[0];
  }

  get polling() {
    return (
      this.env.get('APP_ENV') === 'local' &&
      this.env.get('ZALO_BOT_POLLING') === 'true'
    );
  }

  get webhookSecret(): string {
    return this.env.get<string>('ZALO_WEBHOOK_SECRET', '');
  }

  get botName(): string {
    return (
      this.env.get<string>('ZALO_BOT_NAME', '').trim() ||
      'Bot thông báo công việc'
    );
  }

  get botUrl(): string | null {
    const value = this.env.get<string>('ZALO_BOT_URL', '');
    try {
      const url = new URL(value);
      return url.protocol === 'https:' &&
        ['zalo.me', 'bot.zaloplatforms.com', 'bot.zapps.me'].includes(
          url.hostname,
        ) &&
        !url.username &&
        !url.password
        ? url.toString()
        : null;
    } catch {
      return null;
    }
  }

  link(path: string): string {
    try {
      const url = new URL(this.env.get<string>('APP_URL', ''));
      const localHttp =
        this.env.get('APP_ENV') === 'local' &&
        ['localhost', '127.0.0.1'].includes(url.hostname) &&
        url.protocol === 'http:';
      if (
        (!localHttp && url.protocol !== 'https:') ||
        url.username ||
        url.password
      )
        return '';
      return new URL(path, url.origin).toString();
    } catch {
      return '';
    }
  }

  call(method: ZaloMethod, body?: Record<string, unknown>) {
    return callZalo(this.token, method, body);
  }
}
