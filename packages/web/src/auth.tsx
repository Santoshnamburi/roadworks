import { createContext, useContext, useState, useCallback, type ReactNode } from 'react';
import { api, getAccessToken, getRefreshToken, setTokens, clearTokens } from './api';

export interface Me {
  id: number;
  role: string;
  companyId: number | null;
  displayName: string;
}

interface AuthState {
  me: Me | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<Me>;
  logout: () => void;
  refresh: () => Promise<void>;
}

const Ctx = createContext<AuthState>(null as unknown as AuthState);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!getAccessToken()) {
      setMe(null);
      setLoading(false);
      return;
    }
    try {
      const me = await api<Me>('/api/auth/me');
      setMe(me);
    } catch {
      clearTokens();
      setMe(null);
    } finally {
      setLoading(false);
    }
  }, []);

  const login = useCallback(async (username: string, password: string) => {
    const data = await api<{ accessToken: string; refreshToken: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    setTokens(data.accessToken, data.refreshToken);
    const me = await api<Me>('/api/auth/me');
    setMe(me);
    return me;
  }, []);

  const logout = useCallback(() => {
    clearTokens();
    setMe(null);
  }, []);

  return (
    <Ctx.Provider value={{ me, loading, login, logout, refresh }}>{children}</Ctx.Provider>
  );
}

export function useAuth() {
  return useContext(Ctx);
}
