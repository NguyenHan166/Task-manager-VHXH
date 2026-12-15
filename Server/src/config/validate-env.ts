import { isAbsolute } from 'node:path';

type Environment = 'local' | 'staging' | 'production';

export function validateEnv(
  raw: Record<string, unknown>,
): Record<string, unknown> {
  const env = Object.fromEntries(
    Object.entries(raw).map(([key, value]) => [
      key,
      String(value ?? '').trim(),
    ]),
  );
  const errors: string[] = [];
  const appEnv = env.APP_ENV as Environment;
  if (!['local', 'staging', 'production'].includes(appEnv)) {
    errors.push('APP_ENV must be local, staging, or production');
  }
  if (env.BUSINESS_TIMEZONE !== 'Asia/Ho_Chi_Minh') {
    errors.push('BUSINESS_TIMEZONE must be Asia/Ho_Chi_Minh');
  }
  if (env.SYSTEM_CLOCK_OVERRIDE) {
    if (appEnv !== 'local') {
      errors.push('SYSTEM_CLOCK_OVERRIDE is allowed only for local acceptance');
    }
    if (
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(
        env.SYSTEM_CLOCK_OVERRIDE,
      ) ||
      Number.isNaN(Date.parse(env.SYSTEM_CLOCK_OVERRIDE))
    ) {
      errors.push('SYSTEM_CLOCK_OVERRIDE must be an ISO 8601 UTC timestamp');
    }
  }
  try {
    const databaseUrl = new URL(env.DATABASE_URL);
    if (
      !['postgresql:', 'postgres:'].includes(databaseUrl.protocol) ||
      !databaseUrl.hostname ||
      !databaseUrl.username ||
      !databaseUrl.password
    ) {
      errors.push('DATABASE_URL must be a PostgreSQL URL with credentials');
    }
  } catch {
    errors.push('DATABASE_URL must be a valid PostgreSQL URL');
  }
  if (
    !env.ACCESS_TOKEN_SIGNING_KEY ||
    env.ACCESS_TOKEN_SIGNING_KEY.length < 32
  ) {
    errors.push('ACCESS_TOKEN_SIGNING_KEY must be at least 32 characters');
  }
  const initialHash = env.DEFAULT_USER_PASSWORD_HASH_B64;
  if (initialHash) {
    const decoded = Buffer.from(initialHash, 'base64');
    if (
      decoded.toString('base64') !== initialHash ||
      !/^\$2[aby]\$12\$[./A-Za-z0-9]{53}$/.test(decoded.toString('utf8'))
    ) {
      errors.push(
        'DEFAULT_USER_PASSWORD_HASH_B64 must encode a bcrypt cost 12 hash',
      );
    }
  }
  const origins =
    env.FRONTEND_ORIGINS?.split(',').map((origin) => origin.trim()) ?? [];
  if (
    !origins.length ||
    origins.some((origin) => !/^https?:\/\/[^/*]+$/.test(origin))
  ) {
    errors.push('FRONTEND_ORIGINS must contain explicit HTTP(S) origins');
  }
  const numbers: Array<[string, number, number]> = [
    ['PORT', 1, 65535],
    ['ACCESS_TOKEN_TTL_SECONDS', 60, 28_800],
    ['REFRESH_TOKEN_TTL_DAYS', 1, 30],
    ['LOGIN_RATE_LIMIT_PER_MINUTE', 1, 1000],
    ['R2_SIGNED_URL_TTL_SECONDS', 60, 900],
    ['MAX_FILE_SIZE_MB', 1, 1024],
    ['FILE_REMOVED_RETENTION_DAYS', 90, 3650],
    ['REMINDER_INTERVAL_MINUTES', 1, 1440],
    ['REMINDER_BEFORE_HOURS', 1, 720],
    ['BACKUP_RETENTION_DAYS', 30, 3650],
  ];
  for (const [key, min, max] of numbers) {
    const value = Number(env[key]);
    if (!Number.isInteger(value) || value < min || value > max) {
      errors.push(`${key} must be an integer between ${min} and ${max}`);
    }
  }
  if (env.REFRESH_TOKEN_TTL_DAYS !== '7') {
    errors.push('REFRESH_TOKEN_TTL_DAYS must be 7');
  }
  for (const key of [
    'REFRESH_COOKIE_SECURE',
    'REFRESH_COOKIE_HTTP_ONLY',
    'REAL_DATA_APPROVED',
  ]) {
    if (!['true', 'false'].includes(env[key]))
      errors.push(`${key} must be true or false`);
  }
  if (env.REFRESH_COOKIE_HTTP_ONLY !== 'true') {
    errors.push('REFRESH_COOKIE_HTTP_ONLY must be true');
  }
  if (appEnv !== 'local' && env.REFRESH_COOKIE_SECURE !== 'true') {
    errors.push('REFRESH_COOKIE_SECURE must be true outside local');
  }
  if (env.REFRESH_COOKIE_SAME_SITE !== 'Lax') {
    errors.push('REFRESH_COOKIE_SAME_SITE must be Lax');
  }
  if (env.EMAIL_ENABLED && !['true', 'false'].includes(env.EMAIL_ENABLED)) {
    errors.push('EMAIL_ENABLED must be true or false');
  }
  if (env.EMAIL_ENABLED === 'true') {
    if (env.EMAIL_PROVIDER !== 'gmail_api') {
      errors.push('EMAIL_PROVIDER must be gmail_api when email is enabled');
    }
    for (const key of [
      'GMAIL_CLIENT_ID',
      'GMAIL_CLIENT_SECRET',
      'GMAIL_REFRESH_TOKEN',
      'GMAIL_REDIRECT_URI',
      'EMAIL_FROM',
      'EMAIL_FROM_NAME',
    ]) {
      if (!env[key]) errors.push(`${key} is required when email is enabled`);
    }
    if (env.EMAIL_FROM && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(env.EMAIL_FROM)) {
      errors.push('EMAIL_FROM must be a valid email address');
    }
    try {
      const redirect = new URL(env.GMAIL_REDIRECT_URI);
      if (
        redirect.protocol !== 'https:' ||
        redirect.username ||
        redirect.password
      ) {
        errors.push('GMAIL_REDIRECT_URI must be an HTTPS URL');
      }
    } catch {
      errors.push('GMAIL_REDIRECT_URI must be a valid HTTPS URL');
    }
    try {
      const appUrl = new URL(env.APP_URL);
      const localHttp =
        appEnv === 'local' &&
        ['localhost', '127.0.0.1'].includes(appUrl.hostname) &&
        appUrl.protocol === 'http:';
      if (
        (!localHttp && appUrl.protocol !== 'https:') ||
        appUrl.username ||
        appUrl.password
      ) {
        errors.push('APP_URL must be HTTPS except for a local development URL');
      }
    } catch {
      errors.push('APP_URL must be a valid URL when email is enabled');
    }
  }
  if (env.FILE_CLEANUP_BATCH_SIZE) {
    const batchSize = Number(env.FILE_CLEANUP_BATCH_SIZE);
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 500) {
      errors.push(
        'FILE_CLEANUP_BATCH_SIZE must be an integer between 1 and 500',
      );
    }
  }
  const r2Keys = [
    'R2_ACCOUNT_ID',
    'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY',
    'R2_FILE_BUCKET',
  ];
  const suppliedR2 = r2Keys.filter((key) => Boolean(env[key]));
  if (suppliedR2.length > 0 && suppliedR2.length < r2Keys.length) {
    errors.push('R2 configuration must provide all R2_* keys together');
  }
  if (appEnv !== 'local' && suppliedR2.length !== r2Keys.length) {
    errors.push('R2 configuration is required outside local');
  }
  if (suppliedR2.length === r2Keys.length) {
    if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(env.R2_FILE_BUCKET)) {
      errors.push('R2_FILE_BUCKET must be a valid private bucket name');
    }
    if (appEnv !== 'local' && !/^[a-f0-9]{32}$/i.test(env.R2_ACCOUNT_ID)) {
      errors.push('R2_ACCOUNT_ID must be a 32-character Cloudflare account ID');
    }
  }
  if (env.R2_ENDPOINT) {
    try {
      const endpoint = new URL(env.R2_ENDPOINT);
      const localEndpoint = ['localhost', '127.0.0.1', '::1'].includes(
        endpoint.hostname,
      );
      if (
        !['https:', 'http:'].includes(endpoint.protocol) ||
        endpoint.username ||
        endpoint.password ||
        endpoint.search ||
        endpoint.hash ||
        (endpoint.protocol === 'http:' &&
          (appEnv !== 'local' || !localEndpoint))
      ) {
        errors.push(
          'R2_ENDPOINT must be HTTPS, or local HTTP for APP_ENV=local',
        );
      } else if (
        appEnv !== 'local' &&
        env.R2_ACCOUNT_ID &&
        endpoint.hostname !== `${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`
      ) {
        errors.push('R2_ENDPOINT must use this Cloudflare account S3 endpoint');
      }
    } catch {
      errors.push('R2_ENDPOINT must be a valid URL');
    }
  }
  const backupS3Keys = [
    'BACKUP_BUCKET',
    'BACKUP_S3_ENDPOINT',
    'BACKUP_S3_ACCESS_KEY_ID',
    'BACKUP_S3_SECRET_ACCESS_KEY',
  ];
  const suppliedBackupS3Keys = backupS3Keys.filter((key) => Boolean(env[key]));
  const hasLocalBackupStorage = Boolean(env.BACKUP_LOCAL_DIR);
  const hasBackupKey = Boolean(env.BACKUP_ENCRYPTION_KEY);
  if (
    suppliedBackupS3Keys.length > 0 &&
    suppliedBackupS3Keys.length < backupS3Keys.length
  ) {
    errors.push(
      'S3 backup storage must provide the bucket, endpoint and dedicated credentials together',
    );
  }
  if (appEnv !== 'local') {
    if (suppliedBackupS3Keys.length !== backupS3Keys.length || !hasBackupKey) {
      errors.push(
        'Encrypted backup storage with a dedicated private bucket is required outside local',
      );
    }
  } else {
    if (hasLocalBackupStorage && suppliedBackupS3Keys.length > 0) {
      errors.push(
        'Choose either BACKUP_LOCAL_DIR or dedicated S3 backup storage for local use',
      );
    }
    if (
      (hasLocalBackupStorage || suppliedBackupS3Keys.length > 0) &&
      !hasBackupKey
    ) {
      errors.push(
        'Configured local/S3 backup storage requires BACKUP_ENCRYPTION_KEY',
      );
    }
    if (
      hasBackupKey &&
      !hasLocalBackupStorage &&
      suppliedBackupS3Keys.length === 0
    ) {
      errors.push('BACKUP_ENCRYPTION_KEY requires configured backup storage');
    }
  }
  if (
    env.BACKUP_ENCRYPTION_KEY &&
    !/^[a-f0-9]{64}$/i.test(env.BACKUP_ENCRYPTION_KEY)
  ) {
    errors.push(
      'BACKUP_ENCRYPTION_KEY must be 32 bytes encoded as 64 hexadecimal characters',
    );
  }
  if (
    env.BACKUP_BUCKET &&
    (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(env.BACKUP_BUCKET) ||
      env.BACKUP_BUCKET === env.R2_FILE_BUCKET)
  ) {
    errors.push(
      'BACKUP_BUCKET must be a valid bucket separate from R2_FILE_BUCKET',
    );
  }
  if (env.BACKUP_S3_ENDPOINT) {
    try {
      const endpoint = new URL(env.BACKUP_S3_ENDPOINT);
      const localEndpoint = ['localhost', '127.0.0.1', '::1'].includes(
        endpoint.hostname,
      );
      if (
        !['https:', 'http:'].includes(endpoint.protocol) ||
        endpoint.username ||
        endpoint.password ||
        endpoint.search ||
        endpoint.hash ||
        (endpoint.protocol === 'http:' &&
          (appEnv !== 'local' || !localEndpoint))
      ) {
        errors.push(
          'BACKUP_S3_ENDPOINT must be HTTPS, or local HTTP for APP_ENV=local',
        );
      }
    } catch {
      errors.push('BACKUP_S3_ENDPOINT must be a valid URL');
    }
  }
  if (
    env.BACKUP_LOCAL_DIR &&
    (appEnv !== 'local' || !isAbsolute(env.BACKUP_LOCAL_DIR))
  ) {
    errors.push(
      'BACKUP_LOCAL_DIR must be an absolute path and is only allowed for APP_ENV=local',
    );
  }
  if (
    env.BACKUP_SCHEDULE_UTC &&
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(env.BACKUP_SCHEDULE_UTC)
  ) {
    errors.push('BACKUP_SCHEDULE_UTC must use 24-hour UTC HH:mm format');
  }
  if (env.PG_CLIENT_DOCKER_CONTAINER) {
    if (appEnv !== 'local') {
      errors.push('PG_CLIENT_DOCKER_CONTAINER is allowed only for local use');
    }
    if (
      !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(env.PG_CLIENT_DOCKER_CONTAINER)
    ) {
      errors.push(
        'PG_CLIENT_DOCKER_CONTAINER must be a Docker container name or ID',
      );
    }
  }
  if (errors.length)
    throw new Error(`Invalid backend configuration: ${errors.join('; ')}`);
  return raw;
}
