import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../lib/api';
import type { PublicUser } from '../types/api';

const TOKEN_KEY = 'krikbuzz_token';

export function useAuth() {
  const [token, setToken] = useState<string | null>(() => {
    try {
      return localStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  });
  const [user, setUser] = useState<PublicUser | null>(null);
  const [checking, setChecking] = useState<boolean>(Boolean(token));

  useEffect(() => {
    if (!token) {
      setUser(null);
      setChecking(false);
      return;
    }

    let active = true;
    setChecking(true);
    apiFetch<{ user: PublicUser }>('/api/auth/me', { token })
      .then((res) => {
        if (active) setUser(res.user);
      })
      .catch(() => {
        if (!active) return;
        setToken(null);
        setUser(null);
        try {
          localStorage.removeItem(TOKEN_KEY);
        } catch {
          // ignore
        }
      })
      .finally(() => {
        if (active) setChecking(false);
      });

    return () => {
      active = false;
    };
  }, [token]);

  const saveSession = useCallback((nextToken: string, nextUser: PublicUser) => {
    setToken(nextToken);
    setUser(nextUser);
    try {
      localStorage.setItem(TOKEN_KEY, nextToken);
    } catch {
      // ignore
    }
  }, []);

  const login = useCallback(
    async (email: string, password: string) => {
      const res = await apiFetch<{ token: string; user: PublicUser }>('/api/auth/login', {
        method: 'POST',
        body: { email, password },
      });
      saveSession(res.token, res.user);
      return res.user;
    },
    [saveSession],
  );

  const signup = useCallback(
    async (email: string, password: string, name: string) => {
      const res = await apiFetch<{ token: string; user: PublicUser }>('/api/auth/signup', {
        method: 'POST',
        body: { email, password, name },
      });
      saveSession(res.token, res.user);
      return res.user;
    },
    [saveSession],
  );

  const logout = useCallback(() => {
    setToken(null);
    setUser(null);
    try {
      localStorage.removeItem(TOKEN_KEY);
    } catch {
      // ignore
    }
  }, []);

  return { token, user, checking, login, signup, logout };
}
