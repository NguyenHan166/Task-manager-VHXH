import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';

export class GmailApiError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'GmailApiError';
  }
}

type EmailMessage = {
  to: string;
  subject: string;
  text: string;
  html: string;
};

type OAuthResponse = {
  access_token?: unknown;
  expires_in?: unknown;
};

type GmailResponse = { id?: unknown };

const encodeBase64Lines = (value: string) =>
  Buffer.from(value, 'utf8')
    .toString('base64')
    .replace(/.{1,76}/g, '$&\r\n')
    .trimEnd();

const encodeWord = (value: string) =>
  `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`;

@Injectable()
export class GmailApi {
  private cachedToken: string | null = null;
  private tokenExpiresAt = 0;
  private refreshPromise: Promise<string> | null = null;

  constructor(private readonly config: ConfigService) {}

  get configured() {
    return (
      this.config.get<string>('EMAIL_PROVIDER') === 'gmail_api' &&
      Boolean(this.config.get<string>('GMAIL_CLIENT_ID')?.trim()) &&
      Boolean(this.config.get<string>('GMAIL_CLIENT_SECRET')?.trim()) &&
      Boolean(this.config.get<string>('GMAIL_REFRESH_TOKEN')?.trim()) &&
      Boolean(this.config.get<string>('GMAIL_REDIRECT_URI')?.trim()) &&
      Boolean(this.fromEmail) &&
      Boolean(this.fromName)
    );
  }

  get enabled() {
    return (
      this.config.get<string>('EMAIL_ENABLED') === 'true' && this.configured
    );
  }

  get fromEmail() {
    return this.config.get<string>('EMAIL_FROM', '').trim();
  }

  get fromName() {
    return this.config
      .get<string>('EMAIL_FROM_NAME', '')
      .replace(/[\r\n]+/g, ' ')
      .trim();
  }

  async send(message: EmailMessage): Promise<string> {
    if (!this.enabled) throw new GmailApiError('EMAIL_NOT_CONFIGURED');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(message.to)) {
      throw new GmailApiError('INVALID_RECIPIENT');
    }
    const accessToken = await this.getAccessToken();
    const raw = this.rawMessage(message);
    let response: Response;
    try {
      response = await fetch(
        'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${accessToken}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ raw }),
          signal: AbortSignal.timeout(15_000),
        },
      );
    } catch {
      throw new GmailApiError('GMAIL_NETWORK');
    }
    if (!response.ok) {
      throw new GmailApiError(
        response.status === 429
          ? 'GMAIL_RATE_LIMIT'
          : `GMAIL_HTTP_${response.status}`,
      );
    }
    const result = (await response
      .json()
      .catch(() => null)) as GmailResponse | null;
    if (!result || typeof result.id !== 'string' || !result.id) {
      throw new GmailApiError('GMAIL_INVALID_RESPONSE');
    }
    return result.id.slice(0, 128);
  }

  private async getAccessToken() {
    if (this.cachedToken && this.tokenExpiresAt > Date.now() + 60_000) {
      return this.cachedToken;
    }
    if (this.refreshPromise) return this.refreshPromise;
    this.refreshPromise = this.refreshAccessToken();
    try {
      return await this.refreshPromise;
    } finally {
      this.refreshPromise = null;
    }
  }

  private async refreshAccessToken() {
    const body = new URLSearchParams({
      client_id: this.config.get<string>('GMAIL_CLIENT_ID', '').trim(),
      client_secret: this.config.get<string>('GMAIL_CLIENT_SECRET', '').trim(),
      refresh_token: this.config.get<string>('GMAIL_REFRESH_TOKEN', '').trim(),
      grant_type: 'refresh_token',
    });
    let response: Response;
    try {
      response = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body,
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new GmailApiError('GMAIL_OAUTH_NETWORK');
    }
    if (!response.ok)
      throw new GmailApiError(`GMAIL_OAUTH_HTTP_${response.status}`);
    const result = (await response
      .json()
      .catch(() => null)) as OAuthResponse | null;
    if (
      !result ||
      typeof result.access_token !== 'string' ||
      !result.access_token ||
      typeof result.expires_in !== 'number'
    ) {
      throw new GmailApiError('GMAIL_OAUTH_INVALID_RESPONSE');
    }
    this.cachedToken = result.access_token;
    this.tokenExpiresAt = Date.now() + result.expires_in * 1000;
    return this.cachedToken;
  }

  private rawMessage(message: EmailMessage) {
    const boundary = `office_${randomBytes(12).toString('hex')}`;
    const subject = encodeWord(
      message.subject.replace(/[\r\n]+/g, ' ').slice(0, 180),
    );
    const from = `${encodeWord(this.fromName)} <${this.fromEmail}>`;
    const lines = [
      `From: ${from}`,
      `To: ${message.to}`,
      `Subject: ${subject}`,
      'MIME-Version: 1.0',
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      encodeBase64Lines(message.text),
      `--${boundary}`,
      'Content-Type: text/html; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      encodeBase64Lines(message.html),
      `--${boundary}--`,
      '',
    ];
    return Buffer.from(lines.join('\r\n'), 'utf8').toString('base64url');
  }
}
