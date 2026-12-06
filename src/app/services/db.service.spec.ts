import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { DbService } from './db.service';
import { AuthService } from './auth.service';
import { ApiService } from './api.service';

describe('DbService AI polling governance', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('never calls getCoach on the 15-second dashboard polling interval', async () => {
    const getDashboardSpy = vi.fn().mockResolvedValue({
      user: {
        id: 'user-a',
        email: 'user.a@example.invalid',
        disciplineScore: 10,
        xp: 20,
        level: 1,
        currentStreak: 1,
        bestStreak: 1
      },
      analytics: {
        totalMinutes: 25,
        totalSessions: 1,
        completedSessions: 1,
        completionRate: 1,
        focusDays: [],
        bestFocusWindow: null,
        heatmap: [],
        disciplineHistory: []
      },
      missions: [],
      recentUnlocks: [],
      recentSessions: [],
      disciplineHistory: []
    });
    const getCoachSpy = vi.fn().mockResolvedValue({
      coach: {
        mode: 'fallback',
        headline: 'Test',
        insight: 'Test',
        strengths: [],
        risks: [],
        actions: [],
        confidence: 'low'
      },
      meta: {
        cached: false,
        fallbackReason: 'AI_DISABLED',
        model: 'gpt-4.1-mini',
        promptVersion: 'v2.0',
        generatedAt: null
      },
      usage: {
        aiEnabled: false,
        availabilityReason: 'AI_DISABLED',
        accessMode: 'authenticated',
        entitled: true,
        model: 'gpt-4.1-mini',
        dailyRequestsUsed: 0,
        dailyRequestsLimit: 8,
        dailyRequestsRemaining: 8,
        dailyTokensUsed: 0,
        dailyTokensLimit: 20000,
        dailyTokensRemaining: 20000,
        monthlyTokensUsed: 0,
        monthlyTokensLimit: 100000,
        monthlyTokensRemaining: 100000,
        dailyResetAt: new Date().toISOString(),
        monthlyResetAt: new Date().toISOString(),
        lastGeneratedAt: null
      }
    });

    TestBed.configureTestingModule({
      providers: [
        DbService,
        { provide: AuthService, useValue: { user: () => ({ uid: 'user-a' }) } },
        { provide: ApiService, useValue: { getDashboard: getDashboardSpy, getCoach: getCoachSpy } }
      ]
    });

    const db = TestBed.inject(DbService);
    db.initListeners('user-a');
    await Promise.resolve();

    // Advance 60 seconds (4 polling ticks)
    await vi.advanceTimersByTimeAsync(60000);

    expect(getDashboardSpy.mock.calls.length).toBeGreaterThanOrEqual(4);
    expect(getCoachSpy).not.toHaveBeenCalled();

    // Explicit loadCoachIfNeeded calls once, and repeated calls do not duplicate
    await db.loadCoachIfNeeded();
    await db.loadCoachIfNeeded();
    expect(getCoachSpy).toHaveBeenCalledTimes(1);

    db.clearListeners();
  });
});
