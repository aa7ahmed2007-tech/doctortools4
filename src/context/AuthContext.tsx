import React, { createContext, useContext, useState, useEffect, ReactNode, useCallback } from 'react';
import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';

export const SHARED_STORE_ID = 'main_store';
export const DEFAULT_STORE_ACCESS_CODE = '22276';
export const STORE_ADMIN_EMAILS = new Set([
  'fox.tech7777@gmail.com',
  'aa7ahmed.2007@gmail.com',
  'doctortools21@gmail.com',
  'amarreda821@gmail.com',
]);

type AuthContextType = {
  isAuthenticated: boolean;
  firebaseUser: User | null;
  authReady: boolean;
  membershipReady: boolean;
  isStoreAdmin: boolean;
  isStoreMember: boolean;
  hasStoreAccess: boolean;
  loginWithGoogle: () => Promise<{ success: boolean; error?: string }>;
  joinStoreWithCode: (code: string) => Promise<{ success: boolean; error?: string }>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export function AuthProvider({ children }: { children: ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isStoreMember, setIsStoreMember] = useState(false);
  const [membershipReady, setMembershipReady] = useState(false);

  useEffect(() => {
    try {
      localStorage.removeItem('autoserv_auth_state');
    } catch {}

    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (!user) {
        setIsStoreMember(false);
        setMembershipReady(true);
      } else {
        setMembershipReady(false);
      }
    });
    return () => unsubscribe();
  }, []);

  const isStoreAdmin = Boolean(
    firebaseUser?.emailVerified &&
      firebaseUser.email &&
      STORE_ADMIN_EMAILS.has(firebaseUser.email.toLowerCase())
  );

  // Check if a non-admin signed-in Google user is already registered as an authorized store member
  useEffect(() => {
    let active = true;
    if (!authReady) return;
    if (!firebaseUser) {
      setIsStoreMember(false);
      setMembershipReady(true);
      return;
    }
    if (isStoreAdmin) {
      setIsStoreMember(true);
      setMembershipReady(true);
      return;
    }

    const checkMembership = async () => {
      try {
        const memberRef = doc(db, 'users', SHARED_STORE_ID, 'members', firebaseUser.uid);
        const snap = await getDoc(memberRef);
        if (!active) return;
        setIsStoreMember(snap.exists());
      } catch {
        if (!active) return;
        setIsStoreMember(false);
      } finally {
        if (active) setMembershipReady(true);
      }
    };

    checkMembership();
    return () => {
      active = false;
    };
  }, [authReady, firebaseUser, isStoreAdmin]);

  const isAuthenticated = Boolean(firebaseUser);
  const hasStoreAccess = Boolean(firebaseUser && (isStoreAdmin || isStoreMember));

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

  const joinStoreWithCode = useCallback(async (rawCode: string) => {
    const user = auth.currentUser;
    if (!user) {
      return { success: false, error: 'يرجى تسجيل الدخول بحساب Google أولاً.' };
    }
    if (!user.emailVerified) {
      return { success: false, error: 'يجب أن يكون البريد الإلكتروني موثقاً لتفعيل الدخول.' };
    }

    const trimmedCode = rawCode.trim();
    if (trimmedCode.length < 4 || trimmedCode.length > 32) {
      return { success: false, error: 'كود السيستم يجب أن يتكون من 4 أحرف أو أرقام على الأقل.' };
    }

    try {
      const now = Date.now();
      const memberRef = doc(db, 'users', SHARED_STORE_ID, 'members', user.uid);
      await setDoc(memberRef, {
        ownerId: SHARED_STORE_ID,
        uid: user.uid,
        email: (user.email || '').slice(0, 200),
        displayName: (user.displayName || user.email || 'مستخدم النظام').slice(0, 100),
        role: 'member',
        accessCode: trimmedCode,
        createdAt: now,
        updatedAt: now,
      });
      setIsStoreMember(true);
      setMembershipReady(true);
      return { success: true };
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code === 'permission-denied') {
        return { success: false, error: 'كود السيستم غير صحيح. تأكد من الكود الصحيح وحاول مرة أخرى.' };
      }
      return { success: false, error: 'تعذر التحقق من الكود حالياً. تأكد من الاتصال بالإنترنت ثم حاول مرة أخرى.' };
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      setIsStoreMember(false);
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
        membershipReady,
        isStoreAdmin,
        isStoreMember,
        hasStoreAccess,
        loginWithGoogle,
        joinStoreWithCode,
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
