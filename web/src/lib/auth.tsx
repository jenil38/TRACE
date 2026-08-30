"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { ApiError, api, tokenStore, type Principal } from "@/lib/api";

interface AuthState {
  user: Principal | null;
  permissions: string[];
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (payload: {
    email: string;
    password: string;
    displayName: string;
    organisation?: string;
    role?: string;
  }) => Promise<void>;
  logout: () => Promise<void>;
  can: (permission: string) => boolean;
}

const AuthContext = React.createContext<AuthState | null>(null);

export function useAuth() {
  const ctx = React.useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}

/** Capability gate. Client-side only — the server re-checks every request. */
export function useCan() {
  const { can } = useAuth();
  return can;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = React.useState<Principal | null>(null);
  const [permissions, setPermissions] = React.useState<string[]>([]);
  const [loading, setLoading] = React.useState(true);
  const router = useRouter();

  const hydrate = React.useCallback(async () => {
    if (!tokenStore.access) {
      setLoading(false);
      return;
    }
    try {
      const me = await api.me();
      setUser(me.user);
      setPermissions(me.permissions);
    } catch (error) {
      if (error instanceof ApiError && error.isAuth) tokenStore.clear();
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void hydrate();
  }, [hydrate]);

  const adopt = React.useCallback(
    (result: Awaited<ReturnType<typeof api.login>>) => {
      tokenStore.set(result.accessToken, result.refreshToken);
      setUser(result.user);
      setPermissions(result.permissions);
    },
    [],
  );

  const value = React.useMemo<AuthState>(
    () => ({
      user,
      permissions,
      loading,
      login: async (email, password) => adopt(await api.login(email, password)),
      register: async (payload) => adopt(await api.register(payload)),
      logout: async () => {
        try {
          await api.logout();
        } catch {
          /* the local session is cleared regardless */
        }
        tokenStore.clear();
        setUser(null);
        setPermissions([]);
        router.push("/login");
      },
      can: (permission: string) => permissions.includes(permission),
    }),
    [user, permissions, loading, adopt, router],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/**
 * Route guard for the product shell. Renders nothing until the session is
 * resolved, so a protected page never flashes before redirecting.
 */
export function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  React.useEffect(() => {
    if (!loading && !user) {
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    }
  }, [loading, user, router, pathname]);

  if (loading) {
    return (
      <div className="flex h-dvh items-center justify-center bg-base">
        <span className="font-mono text-2xs uppercase tracking-[0.14em] text-ink-tertiary">
          Restoring session…
        </span>
      </div>
    );
  }
  if (!user) return null;
  return <>{children}</>;
}

/**
 * Disabled actions must explain themselves — a greyed button with no reason is
 * a support ticket waiting to happen (docs/11 §5).
 */
export function Can({
  perform,
  children,
  fallback = null,
}: {
  perform: string;
  children: React.ReactNode;
  fallback?: React.ReactNode;
}) {
  const can = useCan();
  return <>{can(perform) ? children : fallback}</>;
}
