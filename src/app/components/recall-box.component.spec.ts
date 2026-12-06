import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { vi } from 'vitest';
import { RecallBoxComponent } from './recall-box.component';
import { App } from '../app';
import { DbService, type UnlockSession } from '../services/db.service';
import { AuthService } from '../services/auth.service';
import { ApiService } from '../services/api.service';
import { formatLocalDateKey } from './analytics-panel.component';

describe('RecallBoxComponent & Monk Mode persistence', () => {
  it('1-3: handles missing user, backend error, and successful unlock', async () => {
    const userSig = signal<{ uid: string; email: string; displayName: string; photoURL: string | null } | null>(null);
    const addUnlockSpy = vi.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({ id: 'u1' });

    TestBed.configureTestingModule({
      imports: [RecallBoxComponent],
      providers: [
        { provide: AuthService, useValue: { user: userSig } },
        { provide: DbService, useValue: { addUnlockSession: addUnlockSpy } }
      ]
    });

    const fixture = TestBed.createComponent(RecallBoxComponent);
    const comp = fixture.componentInstance;
    const unlockedSpy = vi.fn();
    comp.unlocked.subscribe(unlockedSpy);

    const words105 = Array.from({ length: 105 }, (_, i) => `word${i}`).join(' ');
    comp.text.set(words105);
    comp.updateWordCount();

    // 1. User missing -> does not leave loading stuck
    await comp.unlock();
    expect(comp.isUnlocking()).toBe(false);
    expect(comp.unlockError()).toContain('Sign in');
    expect(addUnlockSpy).not.toHaveBeenCalled();

    // 2. Backend failure -> inline error shown & button re-enabled
    userSig.set({ uid: 'user-a', email: 'a@example.invalid', displayName: 'A', photoURL: null });
    await comp.unlock();
    expect(comp.isUnlocking()).toBe(false);
    expect(comp.unlockError()).toContain('Unable to verify Active Recall');
    expect(unlockedSpy).not.toHaveBeenCalled();

    // 3. Successful unlock -> unlocked emitted
    await comp.unlock();
    expect(comp.isUnlocking()).toBe(false);
    expect(comp.unlockError()).toBeNull();
    expect(unlockedSpy).toHaveBeenCalledTimes(1);
  });

  it('4-5: App restores today unlock on refresh and ignores yesterday unlock', () => {
    const userSig = signal<{ uid: string; email: string; displayName: string; photoURL: string | null } | null>({
      uid: 'user-a',
      email: 'a@example.invalid',
      displayName: 'A',
      photoURL: null
    });
    const unlockSig = signal<UnlockSession[]>([]);

    TestBed.configureTestingModule({
      imports: [App],
      providers: [
        {
          provide: AuthService,
          useValue: {
            user: userSig,
            isAuthReady: signal(true),
            isSigningIn: signal(false),
            authError: signal(null),
            login: vi.fn(),
            logout: vi.fn()
          }
        },
        {
          provide: ApiService,
          useValue: {
            apiBaseUrl: 'http://localhost:4001/api',
            health: signal(null),
            lastError: signal(null),
            checkHealth: vi.fn().mockResolvedValue(null),
            syncUser: vi.fn().mockResolvedValue(null)
          }
        },
        {
          provide: DbService,
          useValue: {
            userProfile: signal(null),
            unlockSessions: unlockSig,
            dailyMissions: signal([]),
            focusSessions: signal([]),
            analyticsSummary: signal(null),
            coachInsight: signal(null),
            coachMeta: signal(null),
            aiUsage: signal(null),
            isCoachLoading: signal(false),
            coachError: signal(null),
            syncError: signal(null),
            initListeners: vi.fn(),
            clearListeners: vi.fn(),
            loadCoachIfNeeded: vi.fn()
          }
        }
      ]
    });

    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;

    // Yesterday unlock does NOT unlock today
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    unlockSig.set([
      {
        id: 'old',
        userId: 'user-a',
        recallText: 'old',
        wordCount: 110,
        timestamp: yesterday.toISOString(),
        success: true,
        timeSpent: 0
      }
    ]);
    expect(app.isUnlocked()).toBe(false);

    // Today's successful unlock restores Monk Mode
    const todayIso = new Date().toISOString();
    expect(formatLocalDateKey(new Date(todayIso))).toBe(formatLocalDateKey(new Date()));
    unlockSig.set([
      {
        id: 'today-1',
        userId: 'user-a',
        recallText: 'today',
        wordCount: 110,
        timestamp: todayIso,
        success: true,
        timeSpent: 0
      }
    ]);
    expect(app.isUnlocked()).toBe(true);
  });
});
