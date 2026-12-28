import React from 'react';

import type { InloeContext } from '../config';
import { fetchContext, fetchSession, type SessionState } from './api';
import { syncFavicon } from './branding';

let cached: InloeContext | null = null;
let pending: Promise<InloeContext> | null = null;
const listeners = new Set<() => void>();

let cachedSession: SessionState | null = null;
let pendingSession: Promise<SessionState> | null = null;
const sessionListeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function notifySession(): void {
  for (const listener of sessionListeners) listener();
}

export function cachedSettings(): InloeContext | null {
  return cached;
}

export function loadSettings(force = false): Promise<InloeContext> {
  if (cached && !force) return Promise.resolve(cached);
  if (pending) return pending;
  pending = fetchContext()
    .then((settings) => {
      cached = settings;
      // 保存 logo 后重新拉取设置时，标签页图标一起跟上，不必刷新页面。
      syncFavicon(settings.sidebar.logoUrl);
      pending = null;
      notify();
      return settings;
    })
    .catch((error) => {
      pending = null;
      throw error;
    });
  return pending;
}

export function useInloeSettings(): {
  settings: InloeContext | null;
  error: string;
} {
  const [settings, setSettings] = React.useState(cached);
  const [error, setError] = React.useState('');
  React.useEffect(() => {
    const listener = () => setSettings(cached);
    listeners.add(listener);
    if (!cached) {
      loadSettings().catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : String(reason));
      });
    }
    return () => {
      listeners.delete(listener);
    };
  }, []);
  return { settings, error };
}

export function loadSession(force = false): Promise<SessionState> {
  if (cachedSession && !force) return Promise.resolve(cachedSession);
  if (pendingSession) return pendingSession;
  pendingSession = fetchSession()
    .then((session) => {
      cachedSession = session;
      pendingSession = null;
      notifySession();
      return session;
    })
    .catch((error) => {
      pendingSession = null;
      throw error;
    });
  return pendingSession;
}

export function useInloeSession(): {
  session: SessionState | null;
  error: string;
} {
  const [session, setSession] = React.useState(cachedSession);
  const [error, setError] = React.useState('');
  React.useEffect(() => {
    const listener = () => setSession(cachedSession);
    sessionListeners.add(listener);
    if (!cachedSession) {
      loadSession().catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : String(reason));
      });
    }
    return () => {
      sessionListeners.delete(listener);
    };
  }, []);
  return { session, error };
}
