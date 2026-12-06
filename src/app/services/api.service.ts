import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';

declare global {
  interface Window {
    __LOCK_AND_EARN_CONFIG__?: {
      apiBaseUrl?: string;
    };
  }
}

interface ApiHealth {
  status: string;
  env?: string;
  aiConfigured?: boolean;
}

export interface ApiUserProfile {
  id: string;
  email: string;
  displayName?: string;
  photoUrl?: string;
  disciplineScore: number;
  xp: number;
  level: number;
  currentStreak: number;
  bestStreak: number;
  lastActivityDate?: string | null;
}

export interface ApiMission {
  id: string;
  userId: string;
  missionText: string;
  priority: string;
  targetDate: string;
  completed: boolean;
}

export interface ApiFocusSession {
  id: string;
  userId: string;
  durationMinutes: number;
  mode: string;
  startTime: string;
  endTime?: string | null;
  completed: boolean;
  distractionCount?: number;
}

export interface ApiRecallSession {
  id: string;
  userId: string;
  taskDescription?: string;
  recallText: string;
  wordCount: number;
  timestamp: string;
  success: boolean;
  timeSpentSeconds: number;
}

export interface ApiAnalyticsSummary {
  totalMinutes: number;
  attemptedMinutes?: number;
  totalSessions: number;
  completedSessions: number;
  completionRate: number;
  focusDays: { date: string; totalMinutes: number; completedSessions: number; totalSessions: number }[];
  bestFocusWindow: { hour: number; sessions: number; minutes: number } | null;
  heatmap: { weekday: number; hour: number; minutes: number }[];
  disciplineHistory: { delta: number; totalDisciplineScore: number; totalXp: number; createdAt: string }[];
}

export interface DashboardResponse {
  user: ApiUserProfile;
  analytics: ApiAnalyticsSummary;
  missions: ApiMission[];
  recentUnlocks: ApiRecallSession[];
  recentSessions: ApiFocusSession[];
  disciplineHistory: { delta: number; totalDisciplineScore: number; totalXp: number; createdAt: string }[];
}

export interface CoachResponse {
  mode: 'ai' | 'fallback';
  headline: string;
  insight: string;
  strengths: string[];
  risks: string[];
  actions: string[];
  confidence: 'low' | 'medium' | 'high';
}

export interface CoachMeta {
  cached: boolean;
  idempotentReplay?: boolean;
  fallbackReason: string | null;
  model: string;
  promptVersion: string;
  generatedAt: string | null;
}

export interface AiUsageSummary {
  aiEnabled: boolean;
  availabilityReason: string | null;
  accessMode: 'authenticated' | 'entitlement';
  entitled: boolean;
  model: string;
  dailyRequestsUsed: number;
  dailyRequestsLimit: number;
  dailyRequestsRemaining: number;
  dailyTokensUsed: number;
  dailyTokensLimit: number;
  dailyTokensRemaining: number;
  monthlyTokensUsed: number;
  monthlyTokensLimit: number;
  monthlyTokensRemaining: number;
  dailyResetAt: string;
  monthlyResetAt: string;
  lastGeneratedAt: string | null;
}

export interface CoachApiPayload {
  coach: CoachResponse;
  meta: CoachMeta;
  usage: AiUsageSummary;
  errorCode?: string;
  error?: string;
}

@Injectable({
  providedIn: 'root'
})
export class ApiService {
  private http = inject(HttpClient);
  private readonly baseUrl =
    typeof window !== 'undefined'
      ? window.__LOCK_AND_EARN_CONFIG__?.apiBaseUrl || 'http://localhost:4001/api'
      : 'http://localhost:4001/api';

  get apiBaseUrl(): string {
    return this.baseUrl;
  }

  private getClientTimeZone(): string {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
      return 'UTC';
    }
  }

  health = signal<ApiHealth | null>(null);
  lastError = signal<string | null>(null);

  async checkHealth() {
    try {
      const result = await firstValueFrom(this.http.get<ApiHealth>(`${this.baseUrl}/health`));
      this.health.set(result);
      this.lastError.set(null);
      return result;
    } catch (error) {
      console.error('API health check failed', error);
      this.lastError.set(`API backend is not reachable at ${this.baseUrl}.`);
      this.health.set(null);
      return null;
    }
  }

  async syncUser(user: { id: string; email: string | null; displayName: string | null; photoUrl: string | null }) {
    if (!user.email) return null;

    try {
      return await firstValueFrom(this.http.post(`${this.baseUrl}/users/upsert`, user));
    } catch (error) {
      console.error('Failed to sync user with backend API', error);
      this.lastError.set('Signed-in user could not be synced to the backend API.');
      return null;
    }
  }

  async getDashboard(userId: string) {
    const tz = encodeURIComponent(this.getClientTimeZone());
    return firstValueFrom(this.http.get<DashboardResponse>(`${this.baseUrl}/users/${userId}/dashboard?tz=${tz}`));
  }

  async startFocusSession(payload: { userId: string; durationMinutes: number; mode: string; taskId?: string | null }) {
    return firstValueFrom(this.http.post<{ session: ApiFocusSession }>(`${this.baseUrl}/focus-sessions/start`, payload));
  }

  async stopFocusSession(
    sessionId: string,
    payload: { completed: boolean; distractionCount?: number; recallWordCount?: number; stoppedAt?: string; timeZone?: string }
  ) {
    return firstValueFrom(
      this.http.post<{ session: ApiFocusSession; user: ApiUserProfile; disciplineDelta: number; xpAward: number }>(
        `${this.baseUrl}/focus-sessions/${sessionId}/stop`,
        {
          ...payload,
          timeZone: payload.timeZone || this.getClientTimeZone()
        }
      )
    );
  }

  async addMission(payload: { userId: string; missionText: string; priority?: string; targetDate?: string }) {
    return firstValueFrom(this.http.post<{ mission: ApiMission }>(`${this.baseUrl}/missions`, payload));
  }

  async updateMission(missionId: string, payload: Partial<ApiMission>) {
    return firstValueFrom(this.http.patch<{ mission: ApiMission }>(`${this.baseUrl}/missions/${missionId}`, payload));
  }

  async submitRecall(payload: {
    userId: string;
    taskDescription?: string;
    recallText: string;
    wordCount: number;
    timeSpentSeconds?: number;
  }) {
    return firstValueFrom(
      this.http.post<{
        recall: ApiRecallSession;
        evaluation: { success: boolean; minimumWordsMet: boolean; qualityBand: string };
      }>(`${this.baseUrl}/active-recall`, payload)
    );
  }

  async getAnalyticsSummary(userId: string) {
    const tz = encodeURIComponent(this.getClientTimeZone());
    return firstValueFrom(this.http.get<{ analytics: ApiAnalyticsSummary }>(`${this.baseUrl}/analytics/${userId}/summary?tz=${tz}`));
  }

  async getCoach(options: { refresh?: boolean; idempotencyKey?: string } = {}) {
    return firstValueFrom(
      this.http.post<CoachApiPayload>(`${this.baseUrl}/ai/coach`, {
        refresh: Boolean(options.refresh),
        idempotencyKey: options.idempotencyKey || null
      })
    );
  }

  async getAiUsage() {
    return firstValueFrom(this.http.get<{ usage: AiUsageSummary }>(`${this.baseUrl}/ai/usage`));
  }
}
