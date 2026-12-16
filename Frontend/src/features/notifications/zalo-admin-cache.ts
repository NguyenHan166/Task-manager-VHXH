import { apiClient } from "../../shared/api-client";

export interface ZaloAdminConfig {
  monthlyLimit: number;
  userDailyLimit: number;
}

export interface ZaloAdminOverview {
  available: boolean;
  botName: string;
  polling: boolean;
  total: number;
  linked: number;
  enabled: number;
  sentToday: number;
  sentMonth: number;
  usedMonth: number;
  states: Record<string, number>;
  settings: ZaloAdminConfig;
  titles: Record<string, string>;
  templates: Record<string, string>;
  defaultTemplates: Record<string, string>;
  variables: string[];
}

const CACHE_TTL_MS = 30_000;
let cached: { value: ZaloAdminOverview; expiresAt: number } | null = null;
let inFlight: Promise<ZaloAdminOverview> | null = null;

export function invalidateZaloOverviewCache(): void {
  cached = null;
}

export async function getZaloAdminOverview(
  options: { force?: boolean; signal?: AbortSignal } = {},
): Promise<ZaloAdminOverview> {
  if (!options.force && cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }
  if (!options.force && inFlight) {
    return inFlight;
  }
  const request = apiClient
    .request<ZaloAdminOverview>("/admin/zalo", { signal: options.signal })
    .then((result) => {
      cached = { value: result, expiresAt: Date.now() + CACHE_TTL_MS };
      return result;
    })
    .finally(() => {
      if (inFlight === request) inFlight = null;
    });
  inFlight = request;
  return request;
}
