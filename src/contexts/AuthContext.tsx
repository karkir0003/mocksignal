import { createContext, useContext, useEffect, useState, useMemo, useRef, ReactNode } from 'react';
import { Session, User } from '@supabase/supabase-js';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { fetchApi } from '../lib/apiClient';
import { NO_CAPABILITIES, type UserCapabilities } from '../lib/permissions';
import { Profile, UserRole } from '../types';

interface AuthContextType {
  user: User | null;
  session: Session | null;
  profile: Profile | null;
  role: UserRole | null;
  /** What the user may do, as returned by the API. Prefer this over checking roles. */
  capabilities: UserCapabilities;
  isAdmin: boolean;
  isInterviewer: boolean;
  canGrade: boolean;
  isLoading: boolean;
  isConfigured: boolean;
  signInWithPassword: (email: string, password?: string) => Promise<{ error: Error | null }>;
  signInWithMagicLink: (email: string, redirectTo?: string) => Promise<{ error: Error | null }>;
  signInWithGoogle: () => Promise<{ error: Error | null }>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loadedCapabilities, setLoadedCapabilities] = useState<UserCapabilities>(NO_CAPABILITIES);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const lastLoadedTokenRef = useRef<string | null>(null);
  const inFlightFetchRef = useRef<{ token: string; promise: Promise<void> } | null>(null);

  const fetchProfile = async (
    accessToken: string | undefined,
    options: { force?: boolean; isActive?: () => boolean } = {}
  ) => {
    if (!accessToken) {
      return;
    }

    const isActive = options.isActive ?? (() => true);

    if (!options.force && lastLoadedTokenRef.current === accessToken) {
      return;
    }

    if (!options.force && inFlightFetchRef.current?.token === accessToken) {
      return inFlightFetchRef.current.promise;
    }

    const runFetch = (async () => {
      try {
        const res = await fetchApi('/api/v1/auth/profile', '/api/v1/auth/profile', {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        });

        if (!res.ok) {
          console.warn('Error fetching profile:', res.status);
          if (res.status === 401 && isActive()) {
            lastLoadedTokenRef.current = null;
            inFlightFetchRef.current = null;
            setSession(null);
            setUser(null);
            setProfile(null);
            void supabase.auth.signOut({ scope: 'local' });
          }
          return;
        }

        const payload = (await res.json()) as {
          profile?: Profile;
          capabilities?: UserCapabilities;
        };

        if (payload?.profile && isActive()) {
          setProfile(payload.profile);
          setLoadedCapabilities(payload.capabilities ?? NO_CAPABILITIES);
          lastLoadedTokenRef.current = accessToken;
        }
      } catch (err) {
        console.error('Failed to load user profile:', err);
      } finally {
        if (inFlightFetchRef.current?.token === accessToken) {
          inFlightFetchRef.current = null;
        }
      }
    })();

    inFlightFetchRef.current = { token: accessToken, promise: runFetch };
    return runFetch;
  };

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setIsLoading(false);
      return;
    }

    let isMounted = true;
    const isActive = () => isMounted;

    // Initial session fetch
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!isMounted) return;
      setSession(session);
      setUser(session?.user ?? null);
      if (session?.access_token) {
        fetchProfile(session.access_token, { isActive }).finally(() => {
          if (isMounted) setIsLoading(false);
        });
      } else {
        setIsLoading(false);
      }
    });

    // Listen to auth state changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (_event, newSession) => {
      if (!isMounted) return;
      setSession(newSession);
      setUser(newSession?.user ?? null);
      if (newSession?.access_token) {
        await fetchProfile(newSession.access_token, { isActive });
      } else {
        lastLoadedTokenRef.current = null;
        inFlightFetchRef.current = null;
        setProfile(null);
      }
      if (isMounted) setIsLoading(false);
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const signInWithPassword = async (email: string, password = 'password123') => {
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: email.toLowerCase().trim(),
        password,
      });
      return { error };
    } catch (err: unknown) {
      return { error: err as Error };
    }
  };

  const signInWithMagicLink = async (email: string, redirectTo?: string) => {
    try {
      const redirectUrl = redirectTo || `${window.location.origin}/login`;
      const { error } = await supabase.auth.signInWithOtp({
        email: email.toLowerCase().trim(),
        options: {
          emailRedirectTo: redirectUrl,
        },
      });
      return { error };
    } catch (err: unknown) {
      return { error: err as Error };
    }
  };

  const signInWithGoogle = async () => {
    try {
      const redirectUrl = `${window.location.origin}/login`;
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: redirectUrl,
        },
      });
      return { error };
    } catch (err: unknown) {
      return { error: err as Error };
    }
  };

  const signOut = async () => {
    await supabase.auth.signOut();
    lastLoadedTokenRef.current = null;
    inFlightFetchRef.current = null;
    setSession(null);
    setUser(null);
    setProfile(null);
  };

  const refreshProfile = async () => {
    const token =
      session?.access_token ?? (await supabase.auth.getSession()).data.session?.access_token;
    if (token) {
      await fetchProfile(token, { force: true });
    }
  };

  const capabilities = profile ? loadedCapabilities : NO_CAPABILITIES;
  const isAdmin = useMemo(() => profile?.role === 'admin', [profile]);
  const isInterviewer = useMemo(() => profile?.role === 'interviewer', [profile]);
  const { canGrade } = capabilities;
  const role = useMemo(() => profile?.role ?? null, [profile]);

  return (
    <AuthContext.Provider
      value={{
        user,
        session,
        profile,
        role,
        capabilities,
        isAdmin,
        isInterviewer,
        canGrade,
        isLoading,
        isConfigured: isSupabaseConfigured,
        signInWithPassword,
        signInWithMagicLink,
        signInWithGoogle,
        signOut,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
