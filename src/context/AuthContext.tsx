import React, { createContext, useContext, useState, useEffect, ReactNode, useCallback } from 'react';
import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { auth } from '../lib/firebase';

type AuthContextType = {
  isAuthenticated: boolean;
  firebaseUser: User | null;
  authReady: boolean;
  loginWithGoogle: () => Promise<{ success: boolean; error?: string }>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export function AuthProvider({ children }: { children: ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  useEffect(() => {
    try {
      localStorage.removeItem('autoserv_auth_state');
    } catch {}

    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
    });
    return () => unsubscribe();
  }, []);

  const isAuthenticated = Boolean(firebaseUser);

  const loginWithGoogle = useCallback(async () => {
    try {
      await signInWithPopup(auth, googleProvider);
      return { success: true };
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return { success: false, error: 'تم إلغاء نافذة تسجيل الدخول.' };
      }
      if (code === 'auth/popup-blocked') {
        return { success: false, error: 'تم حظر النافذة المنبثقة. يرجى السماح بالنوافذ المنبثقة ثم المحاولة مرة أخرى.' };
      }
      if (code === 'auth/unauthorized-domain') {
        return {
          success: false,
          error: 'هذا النطاق غير مضاف في إعدادات Firebase Authentication (Authorized domains). أضف النطاق ثم أعد المحاولة.',
        };
      }
      return { success: false, error: 'تعذر تسجيل الدخول حالياً. تأكد من الاتصال بالإنترنت ثم حاول مرة أخرى.' };
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      if (auth.currentUser) {
        await signOut(auth);
      }
    } catch (err) {
      console.warn('Sign out warning:', err);
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        isAuthenticated,
        firebaseUser,
        authReady,
        loginWithGoogle,
        logout,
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
