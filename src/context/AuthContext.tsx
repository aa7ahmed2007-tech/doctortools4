import React, { createContext, useContext, useState, useEffect, ReactNode, useCallback } from 'react';
import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { auth } from '../lib/firebase';

type AuthContextType = {
  isAuthenticated: boolean;
  firebaseUser: User | null;
  authReady: boolean;
  loginWithGoogle: () => Promise<{ success: boolean; error?: string }>;
  login: (pass: string) => Promise<{ success: boolean; error?: string }>;
  logout: () => Promise<void>;
  changePassword: (currentPass: string, newPass: string) => Promise<{ success: boolean; error?: string }>;
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export function AuthProvider({ children }: { children: ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isLocalAuth, setIsLocalAuth] = useState(() => {
    try {
      return localStorage.getItem('autoserv_auth_state') === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
    });
    return () => unsubscribe();
  }, []);

  const isAuthenticated = Boolean(firebaseUser) || isLocalAuth;

  const loginWithGoogle = useCallback(async () => {
    try {
      await signInWithPopup(auth, googleProvider);
      try {
        localStorage.setItem('autoserv_auth_state', 'true');
      } catch {}
      setIsLocalAuth(true);
      return { success: true };
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return { success: false, error: 'تم إلغاء نافذة تسجيل الدخول بحساب Google.' };
      }
      if (code === 'auth/popup-blocked') {
        return { success: false, error: 'تم حظر النافذة المنبثقة. يرجى السماح بالنوافذ المنبثقة لهذا الموقع ثم المحاولة مرة أخرى.' };
      }
      return { success: false, error: 'تعذر تسجيل الدخول بحساب Google حالياً. يرجى المحاولة مرة أخرى.' };
    }
  }, []);

  const login = useCallback(async (pass: string) => {
    const savedPassword = localStorage.getItem('autoserv_password') || 'admin';
    if (pass.trim() === savedPassword) {
      setIsLocalAuth(true);
      localStorage.setItem('autoserv_auth_state', 'true');
      return { success: true };
    }
    return {
      success: false,
      error: `كلمة المرور غير صحيحة. ${savedPassword === 'admin' ? '(استخدم: admin)' : ''}`.trim(),
    };
  }, []);

  const logout = useCallback(async () => {
    try {
      if (auth.currentUser) {
        await signOut(auth);
      }
    } catch (err) {
      console.warn('Sign out warning:', err);
    }
    setIsLocalAuth(false);
    try {
      localStorage.removeItem('autoserv_auth_state');
    } catch {}
  }, []);

  const changePassword = useCallback(async (currentPass: string, newPass: string) => {
    const savedPassword = localStorage.getItem('autoserv_password') || 'admin';
    if (currentPass !== savedPassword) {
      return { success: false, error: 'كلمة المرور الحالية غير صحيحة!' };
    }
    localStorage.setItem('autoserv_password', newPass);
    return { success: true };
  }, []);

  return (
    <AuthContext.Provider
      value={{
        isAuthenticated,
        firebaseUser,
        authReady,
        loginWithGoogle,
        login,
        logout,
        changePassword,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
