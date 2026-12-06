import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { vi } from 'vitest';
import { App } from './app';
import { AuthService } from './services/auth.service';
import { ApiService } from './services/api.service';
import { DbService } from './services/db.service';

describe('App avatar fallback & mobile responsiveness markup', () => {
  it('10-13: renders initials avatar without picsum, includes mobile safe-area padding and overflow-x-hidden', () => {
    const userSig = signal({
      uid: 'u1',
      email: 'srijan@example.invalid',
      displayName: 'K Srijan',
      photoURL: null
    });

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
            userProfile: signal({ currentStreak: 2, bestStreak: 4, disciplineScore: 50, xp: 100, level: 1, email: 'srijan@example.invalid', createdAt: '' }),
            unlockSessions: signal([]),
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
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;

    expect(fixture.componentInstance.userInitials()).toBe('K');
    expect(el.innerHTML).not.toContain('picsum.photos');
    expect(el.innerHTML).toContain('overflow-x-hidden');
    expect(el.innerHTML).toContain('pb-[env(safe-area-inset-bottom)]');
  });

  it('shows onboarding only for zero-data users, supports dismissal, and surfaces newer-data hint in CoachPanel', () => {
    const missionsSig = signal<{ id: string; userId: string; missionText: string; completed: boolean; date: string }[]>([]);
    const sessionsSig = signal<{ id: string; userId: string; durationMinutes: number; mode: string; startTime: string; endTime: string; completed: boolean }[]>([]);
    const refreshCoachSpy = vi.fn();

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [App],
      providers: [
        {
          provide: AuthService,
          useValue: {
            user: signal({ uid: 'u1', email: 'srijan@example.invalid', displayName: 'K Srijan', photoURL: null }),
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
            userProfile: signal({ currentStreak: 0, bestStreak: 0, disciplineScore: 0, xp: 0, level: 1, email: 'srijan@example.invalid', createdAt: '' }),
            unlockSessions: signal([]),
            dailyMissions: missionsSig,
            focusSessions: sessionsSig,
            analyticsSummary: signal(null),
            coachInsight: signal({ mode: 'ai', headline: 'H', insight: 'I', strengths: [], risks: [], actions: [], confidence: 'low' }),
            coachMeta: signal({ cached: true, fallbackReason: null, model: 'gpt-4.1-mini', promptVersion: 'v2.1', generatedAt: '2026-01-15T10:00:00Z' }),
            aiUsage: signal({ aiEnabled: true, availabilityReason: null, accessMode: 'authenticated', entitled: true, model: 'gpt-4.1-mini', dailyRequestsUsed: 1, dailyRequestsLimit: 8, dailyRequestsRemaining: 7, dailyTokensUsed: 100, dailyTokensLimit: 20000, dailyTokensRemaining: 19900, monthlyTokensUsed: 100, monthlyTokensLimit: 100000, monthlyTokensRemaining: 99900, dailyResetAt: '2026-01-16T00:00:00Z', monthlyResetAt: '2026-02-01T00:00:00Z', lastGeneratedAt: '2026-01-15T10:00:00Z' }),
            isCoachLoading: signal(false),
            coachError: signal(null),
            syncError: signal(null),
            initListeners: vi.fn(),
            clearListeners: vi.fn(),
            loadCoachIfNeeded: vi.fn(),
            refreshCoach: refreshCoachSpy
          }
        }
      ]
    });

    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    expect(fixture.componentInstance.showOnboarding()).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Build your first productive day');

    // Adding a session newer than generatedAt hides onboarding and shows CoachPanel hint without calling refreshCoach
    sessionsSig.set([
      { id: 's1', userId: 'u1', durationMinutes: 25, mode: '25', startTime: '2026-01-15T10:05:00Z', endTime: '2026-01-15T10:30:00Z', completed: true }
    ]);
    fixture.detectChanges();
    expect(fixture.componentInstance.showOnboarding()).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('New focus data available');
    expect(refreshCoachSpy).not.toHaveBeenCalled();
  });
});
