import { Component, Input, OnDestroy, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatIconModule } from '@angular/material/icon';
import { DbService } from '../services/db.service';
import { AuthService } from '../services/auth.service';

@Component({
  selector: 'app-timer',
  standalone: true,
  imports: [CommonModule, MatIconModule],
  template: `
    <div class="bg-zinc-900 border border-zinc-800 rounded-2xl p-6 shadow-xl relative overflow-hidden flex flex-col items-center justify-center min-h-[300px]">
      @if (!isUnlocked) {
        <div class="absolute inset-0 bg-zinc-950/80 backdrop-blur-sm z-10 flex flex-col items-center justify-center p-6 text-center">
          <div class="w-16 h-16 bg-zinc-800 rounded-full flex items-center justify-center mb-4">
            <mat-icon class="text-zinc-500 text-3xl">lock</mat-icon>
          </div>
          <h3 class="text-xl font-bold text-zinc-100 mb-2">Monk Mode Locked</h3>
          <p class="text-zinc-400 max-w-xs">Complete the active recall exercise to unlock your focus session.</p>
        </div>
      }

      <!-- Timer UI -->
      <div class="relative w-48 h-48 flex items-center justify-center mb-6">
        <svg class="w-full h-full transform -rotate-90" viewBox="0 0 100 100">
          <circle cx="50" cy="50" r="45" fill="none" class="stroke-zinc-800" stroke-width="4"></circle>
          <circle cx="50" cy="50" r="45" fill="none" class="stroke-emerald-500 transition-all duration-300 ease-linear" stroke-width="4"
                  [attr.stroke-dasharray]="283"
                  [attr.stroke-dashoffset]="283 - (283 * progress())"></circle>
        </svg>
        <div class="absolute flex flex-col items-center">
          <span class="text-4xl font-mono font-bold text-zinc-100 tracking-tighter">{{ formatTime(timeLeft()) }}</span>
          <span class="text-xs text-zinc-500 uppercase tracking-widest mt-1">{{ mode() }} min</span>
        </div>
      </div>

      @if (timerError()) {
        <div class="mb-4 w-full max-w-sm rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-200 text-center">
          {{ timerError() }}
        </div>
      }

      <div class="flex items-center gap-4">
        @if (!isActive() && !isSettling()) {
          <button type="button" (click)="setMode(25)" [class.bg-zinc-800]="mode() === 25" class="px-4 py-2 rounded-full text-sm font-medium text-zinc-400 hover:text-zinc-100 transition-colors">25m</button>
          <button type="button" (click)="setMode(60)" [class.bg-zinc-800]="mode() === 60" class="px-4 py-2 rounded-full text-sm font-medium text-zinc-400 hover:text-zinc-100 transition-colors">60m</button>
        }
      </div>

      <div class="mt-6 flex flex-wrap justify-center gap-3">
        @if (!isActive()) {
          <button type="button"
                  (click)="startTimer()"
                  [disabled]="isSettling()"
                  class="bg-emerald-500 hover:bg-emerald-400 disabled:bg-zinc-800 disabled:text-zinc-500 disabled:cursor-not-allowed text-zinc-950 px-8 py-3 rounded-xl font-semibold flex items-center gap-2 transition-colors shadow-[0_0_15px_rgba(16,185,129,0.2)]">
            <mat-icon>{{ isSettling() ? 'hourglass_top' : 'play_arrow' }}</mat-icon>
            {{ isSettling() ? 'Saving Session...' : 'Start Focus' }}
          </button>
        } @else if (confirmingStop()) {
          <div class="flex flex-wrap items-center justify-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5">
            <span class="text-xs font-semibold text-red-200 mr-1">Stop Early?</span>
            <button type="button"
                    (click)="cancelStop()"
                    [disabled]="isSettling()"
                    class="bg-zinc-800 hover:bg-zinc-700 text-zinc-100 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors">
              Keep Focusing
            </button>
            <button type="button"
                    (click)="confirmStopTimer()"
                    [disabled]="isSettling()"
                    class="bg-red-500 hover:bg-red-400 disabled:opacity-50 text-zinc-950 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors">
              Confirm Stop
            </button>
          </div>
        } @else {
          <button type="button"
                  (click)="togglePause()"
                  [disabled]="isSettling()"
                  class="bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-zinc-100 px-6 py-3 rounded-xl font-semibold flex items-center gap-2 transition-colors">
            <mat-icon>{{ isPaused() ? 'play_arrow' : 'pause' }}</mat-icon> {{ isPaused() ? 'Resume' : 'Pause' }}
          </button>
          <button type="button"
                  (click)="requestStop()"
                  [disabled]="isSettling()"
                  class="bg-red-500/10 hover:bg-red-500/20 disabled:opacity-50 text-red-500 px-6 py-3 rounded-xl font-semibold flex items-center gap-2 transition-colors">
            <mat-icon>stop</mat-icon> Stop
          </button>
        }
      </div>
    </div>
  `
})
export class TimerComponent implements OnDestroy {
  @Input() isUnlocked = false;

  db = inject(DbService);
  auth = inject(AuthService);

  mode = signal<25 | 60>(25);
  timeLeft = signal<number>(25 * 60);
  isActive = signal(false);
  isPaused = signal(false);
  isSettling = signal(false);
  confirmingStop = signal(false);
  timerError = signal<string | null>(null);
  progress = signal(0);

  private timerInterval: ReturnType<typeof setInterval> | undefined;
  private sessionId: string | null = null;
  private targetEndTimeMs: number | null = null;
  private remainingOnPauseMs: number | null = null;
  private settledSessionIds = new Set<string>();
  private visibilityListener: (() => void) | undefined;

  constructor() {
    if (typeof document !== 'undefined') {
      this.visibilityListener = () => {
        if (!document.hidden && this.isActive() && !this.isPaused()) {
          this.syncWallClockTick();
        }
      };
      document.addEventListener('visibilitychange', this.visibilityListener);
    }

    effect(() => {
      const user = this.auth.user();
      const sessions = this.db.focusSessions();
      if (!user || this.isActive() || this.isSettling() || this.sessionId) {
        return;
      }

      const active = sessions.find((s) => !s.endTime && s.userId === user.uid && s.id && !this.settledSessionIds.has(s.id));
      if (!active || !active.id) {
        return;
      }

      const durationMinutes = active.durationMinutes === 60 ? 60 : 25;
      const startMs = new Date(active.startTime as string).getTime();
      if (!Number.isFinite(startMs)) {
        return;
      }

      const totalMs = durationMinutes * 60 * 1000;
      const endMs = startMs + totalMs;
      const remainingMs = endMs - Date.now();

      this.mode.set(durationMinutes);
      this.sessionId = active.id;

      if (remainingMs > 0) {
        this.targetEndTimeMs = endMs;
        this.isActive.set(true);
        this.isPaused.set(false);
        this.syncWallClockTick();
        this.runTimer();
      } else {
        this.timeLeft.set(0);
        this.progress.set(1);
        void this.settleSession({ completed: true });
      }
    });
  }

  setMode(minutes: 25 | 60) {
    if (this.isActive() || this.isSettling()) return;
    this.mode.set(minutes);
    this.timeLeft.set(minutes * 60);
    this.progress.set(0);
    this.timerError.set(null);
  }

  formatTime(seconds: number): string {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  }

  async startTimer() {
    if (this.isActive() || this.isSettling()) return;
    this.timerError.set(null);
    this.confirmingStop.set(false);

    const user = this.auth.user();
    if (!user) {
      this.timerError.set('Sign in to start a focus session.');
      return;
    }

    // Reuse existing active session if already present in store
    const existingActive = this.db
      .focusSessions()
      .find((s) => !s.endTime && s.userId === user.uid && s.id && !this.settledSessionIds.has(s.id));

    if (existingActive && existingActive.id) {
      const startMs = new Date(existingActive.startTime as string).getTime();
      const dur = existingActive.durationMinutes === 60 ? 60 : 25;
      this.mode.set(dur);
      this.sessionId = existingActive.id;
      this.targetEndTimeMs = (Number.isFinite(startMs) ? startMs : Date.now()) + dur * 60 * 1000;
      this.isActive.set(true);
      this.isPaused.set(false);
      this.syncWallClockTick();
      this.runTimer();
      return;
    }

    try {
      const docRef = await this.db.addFocusSession({
        userId: user.uid,
        durationMinutes: this.mode(),
        mode: this.mode().toString(),
        startTime: new Date(),
        completed: false
      });
      this.sessionId = docRef.id;
      this.targetEndTimeMs = Date.now() + this.mode() * 60 * 1000;
      this.remainingOnPauseMs = null;
      this.isActive.set(true);
      this.isPaused.set(false);
      this.syncWallClockTick();
      this.runTimer();
    } catch (e) {
      console.error('Failed to start focus session', e);
      this.timerError.set('Unable to start focus session. Check your connection and try again.');
    }
  }

  togglePause() {
    if (!this.isActive() || this.isSettling()) return;

    if (!this.isPaused()) {
      this.remainingOnPauseMs = this.targetEndTimeMs ? Math.max(0, this.targetEndTimeMs - Date.now()) : this.timeLeft() * 1000;
      this.targetEndTimeMs = null;
      this.isPaused.set(true);
    } else {
      const remaining = this.remainingOnPauseMs ?? this.timeLeft() * 1000;
      this.targetEndTimeMs = Date.now() + remaining;
      this.remainingOnPauseMs = null;
      this.isPaused.set(false);
      this.syncWallClockTick();
    }
  }

  requestStop() {
    if (!this.isActive() || this.isSettling()) return;
    this.confirmingStop.set(true);
  }

  cancelStop() {
    this.confirmingStop.set(false);
  }

  async confirmStopTimer() {
    if (this.isSettling()) return;
    this.confirmingStop.set(false);
    this.clearIntervalTimer();
    this.isActive.set(false);
    this.isPaused.set(false);
    this.targetEndTimeMs = null;
    this.remainingOnPauseMs = null;
    await this.settleSession({ completed: false });
    this.resetDisplay();
  }

  private runTimer() {
    this.clearIntervalTimer();
    this.timerInterval = setInterval(() => {
      if (this.isPaused()) return;
      this.syncWallClockTick();
    }, 250);
  }

  syncWallClockTick() {
    if (!this.targetEndTimeMs || this.isSettling()) return;

    const totalMs = this.mode() * 60 * 1000;
    const remainingMs = Math.max(0, this.targetEndTimeMs - Date.now());
    const remainingSec = Math.ceil(remainingMs / 1000);

    this.timeLeft.set(remainingSec);
    this.progress.set(Math.min(1, Math.max(0, 1 - remainingMs / totalMs)));

    if (remainingMs <= 0) {
      this.clearIntervalTimer();
      this.isActive.set(false);
      this.isPaused.set(false);
      this.confirmingStop.set(false);
      this.targetEndTimeMs = null;
      void this.completeOnDeadline();
    }
  }

  private async completeOnDeadline() {
    const ok = await this.settleSession({ completed: true });
    if (ok) {
      this.notifyCompletion();
      this.resetDisplay();
    }
  }

  private async settleSession({ completed }: { completed: boolean }): Promise<boolean> {
    if (!this.sessionId || this.isSettling()) {
      return false;
    }

    const activeId = this.sessionId;
    if (this.settledSessionIds.has(activeId)) {
      return false;
    }

    this.isSettling.set(true);
    this.timerError.set(null);

    try {
      await this.db.updateFocusSession(activeId, {
        endTime: new Date(),
        completed
      });
      this.settledSessionIds.add(activeId);
      this.sessionId = null;
      return true;
    } catch (error) {
      const status = (error as { status?: number })?.status;
      if (status === 409) {
        this.settledSessionIds.add(activeId);
        this.sessionId = null;
        return true;
      }
      console.error('Failed to settle focus session', error);
      this.timerError.set('Could not save session completion. Please retry.');
      return false;
    } finally {
      this.isSettling.set(false);
    }
  }

  private notifyCompletion() {
    if (typeof Notification === 'undefined') {
      return;
    }
    try {
      if (Notification.permission === 'granted') {
        new Notification('Focus Session Complete!', {
          body: `You completed a ${this.mode()} minute session.`
        });
      } else if (Notification.permission !== 'denied' && typeof Notification.requestPermission === 'function') {
        void Notification.requestPermission()
          .then((permission) => {
            if (permission === 'granted') {
              new Notification('Focus Session Complete!', {
                body: `You completed a ${this.mode()} minute session.`
              });
            }
          })
          .catch(() => undefined);
      }
    } catch {
      // Ignore notification errors on restricted environments
    }
  }

  private resetDisplay() {
    this.timeLeft.set(this.mode() * 60);
    this.progress.set(0);
  }

  private clearIntervalTimer() {
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = undefined;
    }
  }

  ngOnDestroy() {
    this.clearIntervalTimer();
    if (this.visibilityListener && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityListener);
      this.visibilityListener = undefined;
    }
  }
}
