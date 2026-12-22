import React, { createContext, useContext, useState, useEffect } from 'react';
import { auth, db } from '../firebase';
import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut as firebaseSignOut,
  onAuthStateChanged,
  updateProfile
} from 'firebase/auth';
import { doc, setDoc, getDoc } from 'firebase/firestore';
import { DEFAULT_HOURLY_RATE } from '../utils/payroll';

const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Listen to Firebase Auth state changes
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (firebaseUser) {
        // Admin status is read from the ID token's custom claim, never from
        // the users/{uid} document - that field is only a UI convenience and
        // is writable by the user themselves.
        let adminClaim = false;
        try {
          // getIdToken() serves a cached token until it nears expiry, so an
          // admin claim granted since the last refresh would not be seen yet.
          // Force a refresh here; it costs one round-trip per sign-in.
          await firebaseUser.getIdToken(true);
          const tokenResult = await firebaseUser.getIdTokenResult();
          adminClaim = tokenResult.claims.admin === true;
        } catch (e) {
          // Non-fatal: a stale token still authenticates against Firestore.
          console.error('Could not refresh ID token:', e);
        }
        setIsAdmin(adminClaim);

        try {
          // Public profile and owner-only pay data live in separate collections
          const [pubSnap, privSnap] = await Promise.all([
            getDoc(doc(db, 'users', firebaseUser.uid)),
            getDoc(doc(db, 'userPrivate', firebaseUser.uid))
          ]);

          if (pubSnap.exists()) {
            const data = pubSnap.data();
            const priv = privSnap.exists() ? privSnap.data() : {};
            setUser({
              uid: firebaseUser.uid,
              email: firebaseUser.email,
              name: data.name || firebaseUser.displayName || 'User',
              jobTitle: data.jobTitle || 'Software Engineer',
              role: data.role || 'staff',
              // No stock photo fallback - Avatar.jsx already renders initials
              // on a null avatar, which reads as a placeholder rather than a
              // stranger's photo.
              avatar: data.avatar || null,
              hourlyRate: Number(priv.hourlyRate ?? DEFAULT_HOURLY_RATE)
            });
          } else {
            // Fallback if document doesn't exist
            const displayName = firebaseUser.displayName || firebaseUser.email.split('@')[0].split('.').map(n => n.charAt(0).toUpperCase() + n.slice(1)).join(' ');
            setUser({
              uid: firebaseUser.uid,
              email: firebaseUser.email,
              name: displayName,
              jobTitle: 'Software Engineer',
              role: 'staff',
              avatar: null,
              hourlyRate: DEFAULT_HOURLY_RATE
            });
          }
        } catch (e) {
          console.error("Error fetching user document from Firestore:", e);
          const displayName = firebaseUser.displayName || firebaseUser.email.split('@')[0].split('.').map(n => n.charAt(0).toUpperCase() + n.slice(1)).join(' ');
          setUser({
            uid: firebaseUser.uid,
            email: firebaseUser.email,
            name: displayName,
            jobTitle: 'Software Engineer',
            role: 'staff',
            avatar: null,
            hourlyRate: DEFAULT_HOURLY_RATE
          });
        }
        setIsAuthenticated(true);
      } else {
        setUser(null);
        setIsAuthenticated(false);
        setIsAdmin(false);
      }
      setLoading(false);
    });

    return unsubscribe;
  }, []);

  const login = async (email, password) => {
    try {
      await signInWithEmailAndPassword(auth, email, password);
      return true;
    } catch (error) {
      throw error;
    }
  };

  const register = async (name, email, password) => {
    try {
      const userCredential = await createUserWithEmailAndPassword(auth, email, password);
      // Update Auth profile display name
      await updateProfile(userCredential.user, { displayName: name });

      const uid = userCredential.user.uid;

      const userData = {
        name: name,
        email: email,
        jobTitle: 'Software Engineer',
        role: 'staff',
        // No photo: there is no upload, and Avatar shows initials
        avatar: null,
        createdAt: new Date().toISOString()
      };

      // Public profile and private pay data are written separately
      await Promise.all([
        setDoc(doc(db, 'users', uid), userData),
        setDoc(doc(db, 'userPrivate', uid), { hourlyRate: DEFAULT_HOURLY_RATE })
      ]);

      setUser({
        uid: uid,
        email: email,
        ...userData,
        hourlyRate: DEFAULT_HOURLY_RATE
      });
      setIsAuthenticated(true);
      return true;
    } catch (error) {
      throw error;
    }
  };

  const logout = async () => {
    setLoading(true);
    try {
      await firebaseSignOut(auth);
      setLoading(false);
      return true;
    } catch (error) {
      setLoading(false);
      throw error;
    }
  };

  return (
    <AuthContext.Provider value={{ user, isAuthenticated, isAdmin, loading, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
