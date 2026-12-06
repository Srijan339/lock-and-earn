import { Injectable, signal } from '@angular/core';
import { auth } from '../../firebase';
import {
  browserLocalPersistence,
  getRedirectResult,
  GoogleAuthProvider,
  setPersistence,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  User
} from 'firebase/auth';

@Injectable({
  providedIn: 'root'
})
export class AuthService {
  user = signal<User | null>(null);
  isAuthReady = signal<boolean>(false);
  isSigningIn = signal<boolean>(false);
  authError = signal<string | null>(null);

  constructor() {
    void this.initializeAuth();

    auth.onAuthStateChanged((user: User | null) => {
      this.user.set(user);
      this.isAuthReady.set(true);
    });
  }

  private async initializeAuth() {
    try {
      await setPersistence(auth, browserLocalPersistence);
      await getRedirectResult(auth);
    } catch (error) {
      this.authError.set(this.formatAuthError(error));
    }
  }

  async login() {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    this.authError.set(null);
    this.isSigningIn.set(true);
    const shouldPreferRedirect = typeof window !== 'undefined' && /android|iphone|ipad|mobile/i.test(window.navigator.userAgent);

    try {
      if (shouldPreferRedirect) {
        await signInWithRedirect(auth, provider);
        return;
      }

      await signInWithPopup(auth, provider);
    } catch (error) {
      const errorCode = this.getErrorCode(error);
      if (errorCode === 'auth/popup-blocked' || errorCode === 'auth/cancelled-popup-request') {
        try {
          await signInWithRedirect(auth, provider);
          return;
        } catch (redirectError) {
          this.authError.set(this.formatAuthError(redirectError));
          console.error('Redirect login error', redirectError);
          return;
        }
      }

      this.authError.set(this.formatAuthError(error));
      console.error('Login error', error);
    } finally {
      this.isSigningIn.set(false);
    }
  }

  async logout() {
    try {
      this.authError.set(null);
      await signOut(auth);
    } catch (error) {
      console.error('Logout error', error);
    }
  }

  clearAuthError() {
    this.authError.set(null);
  }

  async getIdToken(forceRefresh = false): Promise<string | null> {
    const currentUser = auth.currentUser || this.user();
    if (!currentUser) {
      return null;
    }

    try {
      return await currentUser.getIdToken(forceRefresh);
    } catch (error) {
      console.error('Failed to retrieve Firebase ID token', error);
      return null;
    }
  }

  private getErrorCode(error: unknown) {
    if (typeof error === 'object' && error !== null && 'code' in error) {
      return String(error.code);
    }

    return 'unknown';
  }

  private formatAuthError(error: unknown) {
    const errorCode = this.getErrorCode(error);
    const currentHost = typeof window !== 'undefined' ? window.location.hostname : 'your domain';

    switch (errorCode) {
      case 'auth/unauthorized-domain':
        return `This domain is not authorized in Firebase Auth. Add ${currentHost} in Firebase Authentication > Settings > Authorized domains.`;
      case 'auth/operation-not-allowed':
        return 'Google sign-in is not enabled in Firebase Authentication yet. Enable the Google provider in the Firebase console.';
      case 'auth/popup-closed-by-user':
        return 'The sign-in window was closed before authentication completed. Please try again.';
      case 'auth/popup-blocked':
        return 'The browser blocked the sign-in popup. The app will retry using a full-page redirect.';
      case 'auth/network-request-failed':
        return 'A network error interrupted sign-in. Check your connection and try again.';
      case 'auth/invalid-api-key':
        return 'The Firebase API key is invalid. Update the Firebase app configuration before deploying.';
      default:
        return 'Sign-in failed. Check the Firebase configuration and authorized domains, then try again.';
    }
  }
}
