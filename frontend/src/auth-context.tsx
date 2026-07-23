import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { api, tokenStore } from "./api";
import type { AuthResult, PublicUser, RegistrationResult } from "./types";

const ME_CACHE_TTL_MS = 60_000;
const SESSION_USER_KEY = "vip-current-user-cache";

interface CachedUser {
  expiresAt: number;
  user: PublicUser;
}

function readCachedUser(): PublicUser | null {
  if (!tokenStore.access) return null;
  try {
    const raw = sessionStorage.getItem(SESSION_USER_KEY);
    if (!raw) return null;
    const cached = JSON.parse(raw) as CachedUser;
    if (!cached.user || cached.expiresAt <= Date.now()) {
      sessionStorage.removeItem(SESSION_USER_KEY);
      return null;
    }
    return cached.user;
  } catch {
    return null;
  }
}

function writeCachedUser(user: PublicUser) {
  try {
    sessionStorage.setItem(
      SESSION_USER_KEY,
      JSON.stringify({
        expiresAt: Date.now() + ME_CACHE_TTL_MS,
        user,
      }),
    );
  } catch {
    /* ignore */
  }
}

function clearCachedUser() {
  try {
    sessionStorage.removeItem(SESSION_USER_KEY);
  } catch {
    /* ignore */
  }
}

interface AuthContextValue {
  user: PublicUser | null;
  loading: boolean;
  isAdmin: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (
    email: string,
    password: string,
    displayName?: string,
  ) => Promise<RegistrationResult>;
  logout: () => Promise<void>;
  setUser: (user: PublicUser) => void;
  completeAuth: (result: AuthResult) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [initialCachedUser] = useState<PublicUser | null>(() => readCachedUser());
  const [user, setUserState] = useState<PublicUser | null>(initialCachedUser);
  const [loading, setLoading] = useState(() => Boolean(tokenStore.access));

  const setUser = useCallback((nextUser: PublicUser) => {
    writeCachedUser(nextUser);
    setUserState(nextUser);
  }, []);

  const completeAuth = useCallback((result: AuthResult) => {
    tokenStore.set(result);
    writeCachedUser(result.user);
    setUserState(result.user);
  }, []);

  // 启动时若有 token，拉取当前用户
  useEffect(() => {
    let active = true;
    (async () => {
      if (!tokenStore.access) {
        setLoading(false);
        return;
      }
      try {
        const cached = api.peek<PublicUser>("/auth/me");
        if (active && cached) setUser(cached);
        const me = await api.get<PublicUser>("/auth/me", true, {
          ttlMs: ME_CACHE_TTL_MS,
        });
        if (active) setUser(me);
      } catch {
        tokenStore.clear();
        clearCachedUser();
        setUserState(null);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [setUser]);

  const login = useCallback(async (email: string, password: string) => {
    const result = await api.post<AuthResult>(
      "/auth/login",
      { email, password },
      false,
    );
    completeAuth(result);
  }, [completeAuth]);

  const register = useCallback(
    async (email: string, password: string, displayName?: string) => {
      const result = await api.post<RegistrationResult>(
        "/auth/register",
        { email, password, displayName },
        false,
      );
      return result;
    },
    [],
  );

  const logout = useCallback(async () => {
    const refreshToken = tokenStore.refresh;
    if (refreshToken) {
      await api.post("/auth/logout", { refreshToken }, false).catch(() => {});
    }
    tokenStore.clear();
    clearCachedUser();
    setUserState(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      isAdmin: user?.role === "ADMIN",
      login,
      register,
      logout,
      setUser,
      completeAuth,
    }),
    [user, loading, login, register, logout, setUser, completeAuth],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth 必须在 AuthProvider 内使用");
  }
  return ctx;
}
