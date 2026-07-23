import type { AuthTokens } from "./types";

const ACCESS_KEY = "vip-access-token";
const REFRESH_KEY = "vip-refresh-token";
const PUBLIC_GET_TTL_MS = 15 * 60_000;
const AUTH_GET_TTL_MS = 2 * 60_000;
const SESSION_CACHE_PREFIX = "vip-api-cache:";

type CacheStorageKind = "memory" | "session" | "local";

type ApiCacheOption =
  | boolean
  | {
      ttlMs?: number;
      key?: string;
      storage?: CacheStorageKind;
    };

type CacheMatcher = string | RegExp | ((key: string) => boolean);

interface CacheEntry {
  expiresAt: number;
  value: unknown;
}

const getCache = new Map<string, CacheEntry>();
const inflightGet = new Map<string, Promise<unknown>>();
const cacheVersions = new Map<string, number>();

function makeCacheKey(path: string, auth: boolean, key?: string): string {
  return `${auth ? "auth" : "public"}:${key ?? path}`;
}

function sessionCacheKey(key: string): string {
  return `${SESSION_CACHE_PREFIX}${key}`;
}

function getStorage(kind: CacheStorageKind): Storage | null {
  if (kind === "session") return sessionStorage;
  if (kind === "local") return localStorage;
  return null;
}

function readStorageCache(
  kind: CacheStorageKind,
  key: string,
  allowExpired = false,
): CacheEntry | undefined {
  const storage = getStorage(kind);
  if (!storage) return undefined;
  try {
    const raw = storage.getItem(sessionCacheKey(key));
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as CacheEntry;
    if (
      typeof parsed.expiresAt !== "number" ||
      parsed.expiresAt <= Date.now()
    ) {
      if (allowExpired) return parsed;
      storage.removeItem(sessionCacheKey(key));
      return undefined;
    }
    return parsed;
  } catch {
    return undefined;
  }
}

function writeStorageCache(kind: CacheStorageKind, key: string, entry: CacheEntry) {
  const storage = getStorage(kind);
  if (!storage) return;
  try {
    storage.setItem(sessionCacheKey(key), JSON.stringify(entry));
  } catch {
    /* Persistent storage may be unavailable or full; memory cache still works. */
  }
}

function clearStorageCache(kind: CacheStorageKind, matcher?: CacheMatcher) {
  const storage = getStorage(kind);
  if (!storage) return;
  try {
    for (let i = storage.length - 1; i >= 0; i -= 1) {
      const storageKey = storage.key(i);
      if (!storageKey?.startsWith(SESSION_CACHE_PREFIX)) continue;
      const key = storageKey.slice(SESSION_CACHE_PREFIX.length);
      if (matchCacheKey(key, matcher)) {
        storage.removeItem(storageKey);
        cacheVersions.set(key, (cacheVersions.get(key) ?? 0) + 1);
      }
    }
  } catch {
    /* ignore */
  }
}

function matchCacheKey(key: string, matcher?: CacheMatcher): boolean {
  if (!matcher) return true;
  if (typeof matcher === "string") return key.includes(matcher);
  if (matcher instanceof RegExp) return matcher.test(key);
  return matcher(key);
}

export function clearApiCache(matcher?: CacheMatcher): void {
  const keys = new Set([
    ...getCache.keys(),
    ...inflightGet.keys(),
    ...cacheVersions.keys(),
  ]);

  for (const key of keys) {
    if (matchCacheKey(key, matcher)) {
      getCache.delete(key);
      inflightGet.delete(key);
      cacheVersions.set(key, (cacheVersions.get(key) ?? 0) + 1);
    }
  }

  clearStorageCache("session", matcher);
  clearStorageCache("local", matcher);
}

export function peekApiCache<T>(
  path: string,
  auth = true,
  key?: string,
  storage: CacheStorageKind = "memory",
): T | undefined {
  const cacheKey = makeCacheKey(path, auth, key);
  const entry = getCache.get(cacheKey);
  if (entry) {
    if (entry.expiresAt > Date.now()) {
      return entry.value as T;
    }
    getCache.delete(cacheKey);
  }

  if (storage !== "memory") {
    const stored = readStorageCache(storage, cacheKey);
    if (stored) {
      getCache.set(cacheKey, stored);
      return stored.value as T;
    }
  }

  return undefined;
}

function clearAuthCache() {
  clearApiCache((key) => key.startsWith("auth:"));
}

// ===== token 存取 =====
export const tokenStore = {
  get access() {
    return localStorage.getItem(ACCESS_KEY);
  },
  get refresh() {
    return localStorage.getItem(REFRESH_KEY);
  },
  set(tokens: AuthTokens) {
    localStorage.setItem(ACCESS_KEY, tokens.accessToken);
    localStorage.setItem(REFRESH_KEY, tokens.refreshToken);
    clearAuthCache();
  },
  clear() {
    localStorage.removeItem(ACCESS_KEY);
    localStorage.removeItem(REFRESH_KEY);
    clearAuthCache();
  },
};

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

interface ApiOptions {
  method?: string;
  body?: unknown;
  auth?: boolean; // 是否携带 access token，默认 true
  cache?: ApiCacheOption;
}

// 后端统一响应外壳
interface ApiEnvelope<T> {
  success: boolean;
  data?: T;
  message?: string | string[];
}

let refreshPromise: Promise<boolean> | null = null;

function accessTokenExpiresSoon(leewayMs = 30_000): boolean {
  const token = tokenStore.access;
  const payload = token?.split(".")[1];
  if (!payload) return false;

  try {
    const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
    const parsed = JSON.parse(atob(padded)) as { exp?: unknown };
    return (
      typeof parsed.exp === "number" &&
      parsed.exp * 1000 <= Date.now() + leewayMs
    );
  } catch {
    return false;
  }
}

/** 用 refresh token 换新令牌；并发请求共享同一次刷新 */
async function tryRefresh(): Promise<boolean> {
  if (refreshPromise) {
    return refreshPromise;
  }
  const refreshToken = tokenStore.refresh;
  if (!refreshToken) {
    return false;
  }

  refreshPromise = (async () => {
    try {
      const res = await fetch("/api/auth/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken }),
      });
      if (!res.ok) {
        tokenStore.clear();
        return false;
      }
      const json = (await res.json()) as ApiEnvelope<AuthTokens>;
      if (json.data) {
        tokenStore.set(json.data);
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

function extractMessage(message?: string | string[]): string {
  if (Array.isArray(message)) return message.join("；");
  return message ?? "请求失败";
}

function shouldUseGetCache(options: Required<Pick<ApiOptions, "method" | "auth">> & ApiOptions) {
  if (options.method !== "GET" || options.body !== undefined) return false;
  if (options.cache !== undefined) return options.cache !== false;
  return !options.auth;
}

function getCacheTtl(auth: boolean, cache?: ApiCacheOption): number {
  if (cache && typeof cache === "object" && typeof cache.ttlMs === "number") {
    return cache.ttlMs;
  }
  return auth ? AUTH_GET_TTL_MS : PUBLIC_GET_TTL_MS;
}

function getCustomCacheKey(cache?: ApiCacheOption): string | undefined {
  return cache && typeof cache === "object" ? cache.key : undefined;
}

function getCacheStorage(cache?: ApiCacheOption): CacheStorageKind {
  return cache && typeof cache === "object" && cache.storage
    ? cache.storage
    : "memory";
}

async function networkRequest<T>(
  path: string,
  options: ApiOptions,
  isRetry = false,
): Promise<T> {
  const { method = "GET", body, auth = true } = options;

  if (
    auth &&
    !isRetry &&
    tokenStore.refresh &&
    accessTokenExpiresSoon()
  ) {
    const refreshed = await tryRefresh();
    if (!refreshed) tokenStore.clear();
  }

  const headers: Record<string, string> = {};
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (auth && tokenStore.access) {
    headers["Authorization"] = `Bearer ${tokenStore.access}`;
  }

  const res = await fetch(`/api${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  // access 过期：刷新后重试一次
  if (res.status === 401 && auth && !isRetry) {
    const refreshed = await tryRefresh();
    if (refreshed) {
      return networkRequest<T>(path, options, true);
    }
    tokenStore.clear();
  }

  // 204 无内容
  if (res.status === 204) {
    return undefined as T;
  }

  let json: ApiEnvelope<T>;
  try {
    json = (await res.json()) as ApiEnvelope<T>;
  } catch {
    throw new ApiError(res.status, "服务器响应异常");
  }

  if (!res.ok || json.success === false) {
    throw new ApiError(res.status, extractMessage(json.message));
  }

  return json.data as T;
}

async function rawRequest<T>(
  path: string,
  options: ApiOptions,
  isRetry = false,
): Promise<T> {
  const method = options.method ?? "GET";
  const auth = options.auth ?? true;
  const normalized = { ...options, method, auth };

  if (!isRetry && shouldUseGetCache(normalized)) {
    const cacheKey = makeCacheKey(path, auth, getCustomCacheKey(options.cache));
    const storage = getCacheStorage(options.cache);
    const cached = getCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value as T;
    }
    const staleMemory = cached;
    if (cached) getCache.delete(cacheKey);

    const staleStored =
      storage !== "memory" ? readStorageCache(storage, cacheKey, true) : undefined;

    if (storage !== "memory") {
      const stored = readStorageCache(storage, cacheKey);
      if (stored) {
        getCache.set(cacheKey, stored);
        return stored.value as T;
      }
    }

    const pending = inflightGet.get(cacheKey);
    if (pending) return pending as Promise<T>;

    const ttl = getCacheTtl(auth, options.cache);
    const version = cacheVersions.get(cacheKey) ?? 0;
    const stale = staleMemory ?? staleStored;
    const request = networkRequest<T>(path, normalized)
      .then((value) => {
        if (ttl > 0 && (cacheVersions.get(cacheKey) ?? 0) === version) {
          const entry = {
            expiresAt: Date.now() + ttl,
            value,
          };
          getCache.set(cacheKey, entry);
          if (storage !== "memory") {
            writeStorageCache(storage, cacheKey, entry);
          }
        }
        return value;
      })
      .catch((err) => {
        if (stale) {
          return stale.value as T;
        }
        throw err;
      })
      .finally(() => {
        if (inflightGet.get(cacheKey) === request) {
          inflightGet.delete(cacheKey);
        }
      });

    inflightGet.set(cacheKey, request);
    return request;
  }

  return networkRequest<T>(path, normalized, isRetry);
}

export const api = {
  get: <T>(path: string, auth = true, cache?: ApiCacheOption) =>
    rawRequest<T>(path, { auth, cache }),
  post: <T>(path: string, body?: unknown, auth = true) =>
    rawRequest<T>(path, { method: "POST", body, auth }),
  put: <T>(path: string, body?: unknown) =>
    rawRequest<T>(path, { method: "PUT", body }),
  patch: <T>(path: string, body?: unknown) =>
    rawRequest<T>(path, { method: "PATCH", body }),
  delete: <T>(path: string) => rawRequest<T>(path, { method: "DELETE" }),
  peek: peekApiCache,
  invalidate: clearApiCache,
};
