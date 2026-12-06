import { Injectable, inject, signal } from '@angular/core';
import { AuthService } from './auth.service';
import {
  ApiService,
  type AiUsageSummary,
  type ApiAnalyticsSummary,
  type CoachApiPayload,
  type CoachMeta,
  type CoachResponse,
  type ApiFocusSession,
  type ApiMission,
  type ApiRecallSession,
  type ApiUserProfile
} from './api.service';
import { HttpErrorResponse } from '@angular/common/http';

export interface UserProfile {
  id?: string;
  email: string;
  displayName?: string;
  photoURL?: string | null;
  createdAt: Date | string;
  disciplineScore: number;
  xp?: number;
  level?: number;
  bestStreak: number;
  currentStreak: number;
  lastUnlockDate?: string;
  lastActivityDate?: string;
}

export interface UnlockSession {
  id?: string;
  userId: string;
  taskDescription?: string;
  recallText: string;
  wordCount: number;
  timestamp: Date | string;
  success: boolean;
  timeSpent: number;
}

export interface DailyMission {
  id?: string;
  userId: string;
  missionText: string;
  completed: boolean;
  date: string;
  priority?: string;
}

export interface FocusSession {
  id?: string;
  userId: string;
  durationMinutes: number;
  mode: string;
  startTime: Date | string;
  endTime?: Date | string | null;
  completed: boolean;
  distractionCount?: number;
}

@Injectable({
  providedIn: 'root'
})
export class DbService {
  private authService = inject(AuthService);
  private api = inject(ApiService);

  userProfile = signal<UserProfile | null>(null);
  unlockSessions = signal<UnlockSession[]>([]);
  dailyMissions = signal<DailyMission[]>([]);
  focusSessions = signal<FocusSession[]>([]);
  analyticsSummary = signal<ApiAnalyticsSummary | null>(null);
  coachInsight = signal<CoachResponse | null>(null);
  coachMeta = signal<CoachMeta | null>(null);
  aiUsage = signal<AiUsageSummary | null>(null);
  isCoachLoading = signal<boolean>(false);
  coachError = signal<{ errorCode?: string; message: string } | null>(null);
  backendMode = signal<'api'>('api');
  syncError = signal<string | null>(null);

  private refreshInterval: ReturnType<typeof setInterval> | undefined;
  private coachInFlight: Promise<void> | null = null;

  initListeners(userId: string) {
    this.clearListeners();
    void this.refreshFromBackend(userId);
    this.refreshInterval = setInterval(() => {
      void this.refreshFromBackend(userId);
    }, 15000);
  }

  clearListeners() {
    if (this.refreshInterval) {
      clearInterval(this.refreshInterval);
      this.refreshInterval = undefined;
    }
    this.coachInsight.set(null);
    this.coachMeta.set(null);
    this.aiUsage.set(null);
    this.coachError.set(null);
    this.coachInFlight = null;
  }

  async refreshFromBackend(userId: string) {
    try {
      const dashboard = await this.api.getDashboard(userId);
      this.userProfile.set(this.mapApiUser(dashboard.user));
      this.dailyMissions.set(dashboard.missions.map((mission) => this.mapApiMission(mission)));
      this.unlockSessions.set(dashboard.recentUnlocks.map((recall) => this.mapApiRecall(recall)));
      this.focusSessions.set(dashboard.recentSessions.map((session) => this.mapApiSession(session)));
      this.analyticsSummary.set({
        ...dashboard.analytics,
        disciplineHistory: dashboard.disciplineHistory
      });
      this.syncError.set(null);
    } catch (error) {
      console.error('Backend refresh failed', error);
      this.syncError.set('Backend sync failed. Start the API server and database to use the app.');
    }
  }

  async loadCoachIfNeeded() {
    if (this.coachInsight() || this.coachInFlight) {
      return this.coachInFlight;
    }
    return this.fetchCoach({ refresh: false });
  }

  async refreshCoach() {
    if (this.coachInFlight) {
      return this.coachInFlight;
    }
    const idempotencyKey =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `coach-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    return this.fetchCoach({ refresh: true, idempotencyKey });
  }

  private async fetchCoach(options: { refresh: boolean; idempotencyKey?: string }) {
    const task = (async () => {
      this.isCoachLoading.set(true);
      this.coachError.set(null);
      try {
        const res = await this.api.getCoach(options);
        this.coachInsight.set(res.coach);
        this.coachMeta.set(res.meta);
        this.aiUsage.set(res.usage);
      } catch (error) {
        if (error instanceof HttpErrorResponse && error.error && typeof error.error === 'object') {
          const body = error.error as Partial<CoachApiPayload>;
          if (body.coach) this.coachInsight.set(body.coach);
          if (body.meta) this.coachMeta.set(body.meta);
          if (body.usage) this.aiUsage.set(body.usage);
          this.coachError.set({
            errorCode: body.errorCode,
            message: body.error || 'AI Coach is currently unavailable.'
          });
        } else {
          this.coachError.set({ message: 'Unable to reach AI Coach endpoint.' });
        }
      } finally {
        this.isCoachLoading.set(false);
        this.coachInFlight = null;
      }
    })();

    this.coachInFlight = task;
    return task;
  }

  async addUnlockSession(session: Omit<UnlockSession, 'id'>) {
    const result = await this.api.submitRecall({
      userId: session.userId,
      taskDescription: session.taskDescription,
      recallText: session.recallText,
      wordCount: session.wordCount,
      timeSpentSeconds: session.timeSpent
    });
    await this.refreshAfterMutation(session.userId);
    return { id: result.recall.id };
  }

  async addFocusSession(session: Omit<FocusSession, 'id'>) {
    const result = await this.api.startFocusSession({
      userId: session.userId,
      durationMinutes: session.durationMinutes,
      mode: session.mode
    });
    this.focusSessions.set([this.mapApiSession(result.session), ...this.focusSessions()].slice(0, 20));
    return { id: result.session.id };
  }

  async updateFocusSession(id: string, data: Partial<FocusSession>) {
    const userId = this.authService.user()?.uid;
    const recallWordCount = this.unlockSessions()[0]?.wordCount || 0;
    const result = await this.api.stopFocusSession(id, {
      completed: Boolean(data.completed),
      distractionCount: data.distractionCount || 0,
      recallWordCount,
      stoppedAt: new Date().toISOString()
    });
    if (userId) {
      await this.refreshFromBackend(userId);
    } else {
      this.userProfile.set(this.mapApiUser(result.user));
    }
    return result;
  }

  async addDailyMission(mission: Omit<DailyMission, 'id'>) {
    const result = await this.api.addMission({
      userId: mission.userId,
      missionText: mission.missionText,
      priority: mission.priority || 'medium',
      targetDate: mission.date
    });
    await this.refreshAfterMutation(mission.userId);
    return { id: result.mission.id };
  }

  async updateDailyMission(id: string, completed: boolean) {
    const result = await this.api.updateMission(id, { completed });
    const userId = this.authService.user()?.uid;
    if (userId) {
      await this.refreshAfterMutation(userId);
    }
    return result;
  }

  async updateUserProfile(userId: string, data: Partial<UserProfile>) {
    const merged = {
      ...this.userProfile(),
      ...data,
      id: userId
    } as UserProfile;

    this.userProfile.set(merged);
    return merged;
  }

  private async refreshAfterMutation(userId: string) {
    await this.refreshFromBackend(userId);
  }

  private mapApiUser(user: ApiUserProfile): UserProfile {
    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      photoURL: user.photoUrl,
      createdAt: new Date().toISOString(),
      disciplineScore: user.disciplineScore,
      xp: user.xp,
      level: user.level,
      bestStreak: user.bestStreak,
      currentStreak: user.currentStreak,
      lastActivityDate: user.lastActivityDate || undefined,
      lastUnlockDate: user.lastActivityDate || undefined
    };
  }

  private mapApiMission(mission: ApiMission): DailyMission {
    return {
      id: mission.id,
      userId: mission.userId,
      missionText: mission.missionText,
      completed: mission.completed,
      date: mission.targetDate,
      priority: mission.priority
    };
  }

  private mapApiRecall(recall: ApiRecallSession): UnlockSession {
    return {
      id: recall.id,
      userId: recall.userId,
      taskDescription: recall.taskDescription,
      recallText: recall.recallText,
      wordCount: recall.wordCount,
      timestamp: recall.timestamp,
      success: recall.success,
      timeSpent: recall.timeSpentSeconds
    };
  }

  private mapApiSession(session: ApiFocusSession): FocusSession {
    return {
      id: session.id,
      userId: session.userId,
      durationMinutes: session.durationMinutes,
      mode: session.mode,
      startTime: session.startTime,
      endTime: session.endTime,
      completed: session.completed,
      distractionCount: session.distractionCount
    };
  }
}
