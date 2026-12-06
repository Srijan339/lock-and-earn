import { Component, computed, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { AuthService } from './services/auth.service';
import { ApiService } from './services/api.service';
import { DbService } from './services/db.service';
import { MatIconModule } from '@angular/material/icon';
import { RecallBoxComponent } from './components/recall-box.component';
import { TimerComponent } from './components/timer.component';
import { StreakCardComponent } from './components/streak-card.component';
import { DisciplineCardComponent } from './components/discipline-card.component';
import { MissionPanelComponent } from './components/mission-panel.component';
import { AnalyticsPanelComponent, formatLocalDateKey } from './components/analytics-panel.component';
import { CoachPanelComponent } from './components/coach-panel.component';
import { SessionHistoryPanelComponent } from './components/session-history-panel.component';

import { DistractionModalComponent } from './components/distraction-modal.component';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    CommonModule, 
    MatIconModule,
    RecallBoxComponent,
    TimerComponent,
    StreakCardComponent,
    DisciplineCardComponent,
    MissionPanelComponent,
    AnalyticsPanelComponent,
    CoachPanelComponent,
    SessionHistoryPanelComponent,
    DistractionModalComponent
  ],
  template: `
    <div class="min-h-screen bg-zinc-950 text-zinc-100 font-sans flex overflow-x-hidden">
      <!-- Sidebar -->
      @if (auth.user()) {
        <aside class="w-64 bg-zinc-900 border-r border-zinc-800 flex-col hidden md:flex shrink-0">
          <div class="p-6">
            <h1 class="text-2xl font-bold tracking-tight text-emerald-400 flex items-center gap-2">
              <mat-icon>lock</mat-icon> Lock & Earn
            </h1>
          </div>
          <nav aria-label="Primary navigation" class="flex-1 px-4 space-y-2">
            <button type="button" (click)="currentTab.set('dashboard')" [attr.aria-current]="currentTab() === 'dashboard' ? 'page' : null" [class]="currentTab() === 'dashboard' ? 'w-full min-h-[44px] flex items-center gap-3 px-4 py-3 bg-zinc-800/60 text-emerald-400 rounded-xl font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/70' : 'w-full min-h-[44px] flex items-center gap-3 px-4 py-3 text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/30 rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/70'">
              <mat-icon>dashboard</mat-icon> Dashboard
            </button>
            <button type="button" (click)="currentTab.set('analytics')" [attr.aria-current]="currentTab() === 'analytics' ? 'page' : null" [class]="currentTab() === 'analytics' ? 'w-full min-h-[44px] flex items-center gap-3 px-4 py-3 bg-zinc-800/60 text-emerald-400 rounded-xl font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/70' : 'w-full min-h-[44px] flex items-center gap-3 px-4 py-3 text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/30 rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/70'">
              <mat-icon>analytics</mat-icon> Analytics
            </button>
            <button type="button" (click)="currentTab.set('settings')" [attr.aria-current]="currentTab() === 'settings' ? 'page' : null" [class]="currentTab() === 'settings' ? 'w-full min-h-[44px] flex items-center gap-3 px-4 py-3 bg-zinc-800/60 text-emerald-400 rounded-xl font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/70' : 'w-full min-h-[44px] flex items-center gap-3 px-4 py-3 text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/30 rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/70'">
              <mat-icon>settings</mat-icon> Settings
            </button>
          </nav>
          <div class="p-4 border-t border-zinc-800">
            <div class="flex items-center gap-3 px-4 py-3">
              @if (auth.user()?.photoURL; as photoUrl) {
                <img [src]="photoUrl" alt="User avatar" class="w-10 h-10 rounded-full border border-zinc-700 object-cover" referrerpolicy="no-referrer" />
              } @else {
                <div aria-hidden="true" class="w-10 h-10 rounded-full border border-emerald-500/30 bg-emerald-500/15 text-emerald-300 font-bold text-sm flex items-center justify-center shrink-0">
                  {{ userInitials() }}
                </div>
              }
              <div class="flex-1 min-w-0">
                <p class="text-sm font-medium text-zinc-100 truncate">{{ auth.user()?.displayName || 'User' }}</p>
                <button type="button" (click)="auth.logout()" class="text-xs text-zinc-400 hover:text-red-400 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400/70 rounded">Sign out</button>
              </div>
            </div>
          </div>
        </aside>
      }

      <!-- Main Content -->
      <main class="flex-1 min-w-0 flex flex-col min-h-screen md:h-screen overflow-y-auto relative">
        @if (!auth.isAuthReady()) {
          <div class="flex-1 flex items-center justify-center">
            <mat-icon class="animate-spin text-emerald-500">refresh</mat-icon>
          </div>
        } @else if (!auth.user()) {
          <div class="flex-1 flex items-center justify-center p-6">
            <div class="max-w-md w-full bg-zinc-900 border border-zinc-800 rounded-2xl p-8 text-center shadow-xl">
              <div class="w-16 h-16 bg-emerald-500/10 rounded-full flex items-center justify-center mx-auto mb-6">
                <mat-icon class="text-emerald-500 text-3xl">lock_open</mat-icon>
              </div>
              <h2 class="text-2xl font-bold text-white mb-2">Unlock Your Focus</h2>
              <p class="text-zinc-400 mb-8">Sign in to track your discipline, build streaks, and access monk mode.</p>
              @if (auth.authError()) {
                <div class="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-left text-sm text-red-200">
                  {{ auth.authError() }}
                </div>
              }
              <button (click)="auth.login()" [disabled]="auth.isSigningIn()" class="w-full bg-emerald-500 hover:bg-emerald-600 disabled:bg-emerald-800/60 disabled:text-zinc-300 disabled:cursor-not-allowed text-zinc-950 font-semibold py-3 px-4 rounded-xl transition-colors flex items-center justify-center gap-2">
                <mat-icon>{{ auth.isSigningIn() ? 'hourglass_top' : 'login' }}</mat-icon>
                {{ auth.isSigningIn() ? 'Signing in...' : 'Sign in with Google' }}
              </button>
              <p class="mt-4 text-xs text-zinc-500">If sign-in fails after deploying, add your site domain in Firebase Authentication authorized domains.</p>
            </div>
          </div>
        } @else {
          <header class="p-4 sm:p-6 md:px-10 border-b border-zinc-800/50 flex justify-between items-center gap-3 bg-zinc-950/80 backdrop-blur-md sticky top-0 z-10">
            <div class="min-w-0">
              <h2 class="text-lg sm:text-xl font-semibold text-zinc-100 truncate">Welcome back, {{ auth.user()?.displayName?.split(' ')?.[0] || 'User' }}</h2>
              <p class="text-xs sm:text-sm text-zinc-400">{{ currentDate | date:'EEEE, MMMM d' }} <span class="md:hidden">· {{ currentTab() | titlecase }}</span></p>
            </div>
            <div class="flex items-center gap-3 shrink-0">
              <div class="flex items-center gap-1.5 px-3 py-1.5 sm:px-4 sm:py-2 bg-zinc-900 border border-zinc-800 rounded-full">
                <mat-icon class="text-amber-500 text-sm">local_fire_department</mat-icon>
                <span class="text-xs sm:text-sm font-medium whitespace-nowrap">{{ db.userProfile()?.currentStreak || 0 }} Day Streak</span>
              </div>
            </div>
          </header>

          <div class="p-6 md:p-10 max-w-7xl mx-auto w-full space-y-8 pb-24 md:pb-10">
            @switch (currentTab()) {
              @case ('dashboard') {
                @if (showOnboarding()) {
                  <section aria-label="Getting started checklist" class="bg-zinc-900 border border-emerald-500/20 rounded-2xl p-5 shadow-xl">
                    <div class="flex flex-wrap items-center justify-between gap-2 mb-4">
                      <div>
                        <h3 class="text-base font-semibold text-zinc-100">Build your first productive day</h3>
                        <p class="text-xs text-zinc-400 mt-0.5">Complete these three steps to unlock your focus baseline.</p>
                      </div>
                      <button type="button"
                              (click)="onboardingDismissed.set(true)"
                              aria-label="Dismiss onboarding checklist"
                              class="text-xs text-zinc-400 hover:text-zinc-200 px-2.5 py-1.5 min-h-[36px] rounded-lg border border-zinc-800 hover:border-zinc-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/70">
                        Dismiss
                      </button>
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <button type="button"
                              (click)="focusSection('mission-section')"
                              class="text-left p-3 min-h-[44px] rounded-xl border border-zinc-800 bg-zinc-950/70 hover:border-zinc-700 transition-colors flex items-center gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/70">
                        <mat-icon class="text-base shrink-0" [class]="hasMission() ? 'text-emerald-400' : 'text-zinc-500'">
                          {{ hasMission() ? 'check_circle' : 'radio_button_unchecked' }}
                        </mat-icon>
                        <span class="text-xs font-medium text-zinc-200">1. Add your first Daily Mission</span>
                      </button>
                      <button type="button"
                              (click)="focusSection('recall-section')"
                              class="text-left p-3 min-h-[44px] rounded-xl border border-zinc-800 bg-zinc-950/70 hover:border-zinc-700 transition-colors flex items-center gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/70">
                        <mat-icon class="text-base shrink-0" [class]="isUnlocked() ? 'text-emerald-400' : 'text-zinc-500'">
                          {{ isUnlocked() ? 'check_circle' : 'radio_button_unchecked' }}
                        </mat-icon>
                        <span class="text-xs font-medium text-zinc-200">2. Write your 100-word Active Recall</span>
                      </button>
                      <button type="button"
                              (click)="focusSection('timer-section')"
                              class="text-left p-3 min-h-[44px] rounded-xl border border-zinc-800 bg-zinc-950/70 hover:border-zinc-700 transition-colors flex items-center gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/70">
                        <mat-icon class="text-base shrink-0" [class]="hasCompletedSession() ? 'text-emerald-400' : 'text-zinc-500'">
                          {{ hasCompletedSession() ? 'check_circle' : 'radio_button_unchecked' }}
                        </mat-icon>
                        <span class="text-xs font-medium text-zinc-200">3. Complete your first 25-min Focus Block</span>
                      </button>
                    </div>
                  </section>
                }

                <!-- Top Row: Recall & Timer -->
                <div class="grid grid-cols-1 lg:grid-cols-2 gap-8">
                  <div id="recall-section"><app-recall-box (unlocked)="onUnlocked()"></app-recall-box></div>
                  <div id="timer-section"><app-timer [isUnlocked]="isUnlocked()"></app-timer></div>
                </div>

                <!-- Middle Row: Stats & Missions -->
                <div class="grid grid-cols-1 md:grid-cols-3 gap-8">
                  <div class="md:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-8">
                    <app-streak-card></app-streak-card>
                    <app-discipline-card></app-discipline-card>
                  </div>
                  <div id="mission-section"><app-mission-panel></app-mission-panel></div>
                </div>

                <app-coach-panel></app-coach-panel>
              }
              @case ('analytics') {
                <div class="space-y-8">
                  <h2 class="text-2xl font-bold text-zinc-100">Analytics</h2>
                  <app-coach-panel></app-coach-panel>
                  <app-analytics-panel></app-analytics-panel>
                  <app-session-history-panel></app-session-history-panel>
                  <div class="grid grid-cols-1 md:grid-cols-2 gap-8 mt-8">
                    <app-streak-card></app-streak-card>
                    <app-discipline-card></app-discipline-card>
                  </div>
                </div>
              }
              @case ('settings') {
                <div class="space-y-8 max-w-2xl">
                  <h2 class="text-2xl font-bold text-zinc-100">Settings</h2>
                  <div class="bg-zinc-900 border border-zinc-800 rounded-2xl p-6 shadow-xl">
                    <h3 class="text-lg font-medium text-zinc-100 mb-6">Account Profile</h3>
                    <div class="flex items-center gap-6 mb-8">
                      @if (auth.user()?.photoURL; as photoUrl) {
                        <img [src]="photoUrl" alt="User avatar" class="w-20 h-20 rounded-full border border-zinc-700 object-cover" referrerpolicy="no-referrer" />
                      } @else {
                        <div aria-hidden="true" class="w-20 h-20 rounded-full border border-emerald-500/30 bg-emerald-500/15 text-emerald-300 font-bold text-2xl flex items-center justify-center shrink-0">
                          {{ userInitials() }}
                        </div>
                      }
                      <div class="min-w-0">
                        <p class="text-xl font-medium text-zinc-100 truncate">{{ auth.user()?.displayName || 'User' }}</p>
                        <p class="text-sm text-zinc-400 truncate">{{ auth.user()?.email }}</p>
                      </div>
                    </div>
                    <div class="border-t border-zinc-800 pt-6">
                      <button (click)="auth.logout()" class="bg-red-500/10 hover:bg-red-500/20 text-red-500 px-6 py-3 rounded-xl font-semibold transition-colors flex items-center gap-2">
                        <mat-icon>logout</mat-icon> Sign Out
                      </button>
                    </div>
                  </div>
                  <div class="bg-zinc-900 border border-zinc-800 rounded-2xl p-6 shadow-xl space-y-4">
                    <div class="flex items-center justify-between gap-4">
                      <div>
                        <h3 class="text-lg font-medium text-zinc-100">Backend API</h3>
                        <p class="text-sm text-zinc-400">Sessions, scoring, analytics, and AI coach foundation.</p>
                      </div>
                      <div [class]="api.health() ? 'px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-300 border border-emerald-500/20' : 'px-3 py-1 rounded-full text-xs font-semibold bg-amber-500/10 text-amber-200 border border-amber-500/20'">
                        {{ api.health() ? 'Connected' : 'Offline' }}
                      </div>
                    </div>
                    <p class="text-sm text-zinc-300">API URL: <span class="text-emerald-400">{{ api.apiBaseUrl }}</span></p>
                    <p class="text-sm text-zinc-400">AI coach configured: {{ api.health()?.aiConfigured ? 'Yes' : 'No' }}</p>
                    @if (api.lastError()) {
                      <div class="rounded-xl border border-amber-500/20 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
                        {{ api.lastError() }}
                      </div>
                    }
                    @if (db.syncError()) {
                      <div class="rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-100">
                        {{ db.syncError() }}
                      </div>
                    }
                  </div>
                </div>
              }
            }
          </div>
          
          <!-- Mobile Bottom Nav -->
          <nav aria-label="Mobile navigation" class="md:hidden fixed bottom-0 left-0 right-0 bg-zinc-900 border-t border-zinc-800 flex justify-around px-2 pt-2 pb-[env(safe-area-inset-bottom)] z-50">
            <button type="button" (click)="currentTab.set('dashboard')" [attr.aria-current]="currentTab() === 'dashboard' ? 'page' : null" [class]="currentTab() === 'dashboard' ? 'flex flex-col items-center justify-center min-h-[44px] min-w-[64px] p-2 text-emerald-400 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/70' : 'flex flex-col items-center justify-center min-h-[44px] min-w-[64px] p-2 text-zinc-400 hover:text-zinc-200 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/70'">
              <mat-icon>dashboard</mat-icon>
              <span class="text-[11px] font-medium mt-1">Dashboard</span>
            </button>
            <button type="button" (click)="currentTab.set('analytics')" [attr.aria-current]="currentTab() === 'analytics' ? 'page' : null" [class]="currentTab() === 'analytics' ? 'flex flex-col items-center justify-center min-h-[44px] min-w-[64px] p-2 text-emerald-400 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/70' : 'flex flex-col items-center justify-center min-h-[44px] min-w-[64px] p-2 text-zinc-400 hover:text-zinc-200 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/70'">
              <mat-icon>analytics</mat-icon>
              <span class="text-[11px] font-medium mt-1">Analytics</span>
            </button>
            <button type="button" (click)="currentTab.set('settings')" [attr.aria-current]="currentTab() === 'settings' ? 'page' : null" [class]="currentTab() === 'settings' ? 'flex flex-col items-center justify-center min-h-[44px] min-w-[64px] p-2 text-emerald-400 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/70' : 'flex flex-col items-center justify-center min-h-[44px] min-w-[64px] p-2 text-zinc-400 hover:text-zinc-200 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/70'">
              <mat-icon>settings</mat-icon>
              <span class="text-[11px] font-medium mt-1">Settings</span>
            </button>
          </nav>
          
          @if (showDistractionModal) {
            <app-distraction-modal 
              (continue)="dismissModal()" 
              (takeBreak)="takeBreak()">
            </app-distraction-modal>
          }
        }
      </main>
    </div>
  `
})
export class App {
  auth = inject(AuthService);
  api = inject(ApiService);
  db = inject(DbService);
  currentDate = new Date();
  private manualUnlocked = signal(false);
  onboardingDismissed = signal(false);
  hasMission = computed(() => this.db.dailyMissions().length > 0);
  hasCompletedSession = computed(() => this.db.focusSessions().some((s) => s.completed));
  showOnboarding = computed(
    () =>
      !this.onboardingDismissed() &&
      this.db.focusSessions().length === 0 &&
      this.db.dailyMissions().length === 0
  );
  userInitials = computed(() => {
    const user = this.auth.user();
    const source = (user?.displayName || user?.email || '').trim();
    return source ? source[0].toUpperCase() : 'U';
  });
  isUnlocked = computed(() => {
    if (this.manualUnlocked()) return true;
    const user = this.auth.user();
    if (!user) return false;
    const todayKey = formatLocalDateKey(new Date());
    return this.db.unlockSessions().some((session) => {
      if (!session.success || session.userId !== user.uid) return false;
      const dt = new Date(session.timestamp as string);
      return Number.isFinite(dt.getTime()) && formatLocalDateKey(dt) === todayKey;
    });
  });
  showDistractionModal = false;
  currentTab = signal<'dashboard' | 'analytics' | 'settings'>('dashboard');
  private idleTimeout: ReturnType<typeof setTimeout> | undefined;
  private idleResetHandler: (() => void) | undefined;

  constructor() {
    void this.api.checkHealth();

    effect(() => {
      const user = this.auth.user();
      if (user) {
        this.setupIdleDetection();
        void (async () => {
          await this.api.syncUser({
            id: user.uid,
            email: user.email,
            displayName: user.displayName,
            photoUrl: user.photoURL
          });
          this.db.initListeners(user.uid);
        })();
      } else {
        this.db.clearListeners();
        this.manualUnlocked.set(false);
        this.clearIdleDetection();
      }
    });
  }

  onUnlocked() {
    this.manualUnlocked.set(true);
  }

  focusSection(sectionId: string) {
    if (typeof document === 'undefined') return;
    const container = document.getElementById(sectionId);
    if (!container) return;
    if (typeof container.scrollIntoView === 'function') {
      container.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    const target = container.querySelector('button, input, textarea') as HTMLElement | null;
    target?.focus();
  }

  setupIdleDetection() {
    if (!this.idleResetHandler) {
      this.idleResetHandler = () => {
        if (this.showDistractionModal) return;
        clearTimeout(this.idleTimeout);
        this.idleTimeout = setTimeout(() => {
          this.showDistractionModal = true;
        }, 3 * 60 * 1000);
      };

      window.addEventListener('mousemove', this.idleResetHandler);
      window.addEventListener('keydown', this.idleResetHandler);
      window.addEventListener('click', this.idleResetHandler);
      window.addEventListener('scroll', this.idleResetHandler);
    }

    this.idleResetHandler();
  }

  clearIdleDetection() {
    clearTimeout(this.idleTimeout);
    if (this.idleResetHandler) {
      window.removeEventListener('mousemove', this.idleResetHandler);
      window.removeEventListener('keydown', this.idleResetHandler);
      window.removeEventListener('click', this.idleResetHandler);
      window.removeEventListener('scroll', this.idleResetHandler);
      this.idleResetHandler = undefined;
    }
  }

  dismissModal() {
    this.showDistractionModal = false;
    this.setupIdleDetection();
  }

  takeBreak() {
    this.showDistractionModal = false;
    this.setupIdleDetection();
    // Could integrate with timer to start a 5 min break
  }
}
