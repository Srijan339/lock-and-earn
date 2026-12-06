import { Component, OnInit, computed, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatIconModule } from '@angular/material/icon';
import { DbService } from '../services/db.service';

@Component({
  selector: 'app-coach-panel',
  standalone: true,
  imports: [CommonModule, MatIconModule],
  template: `
    <div class="bg-zinc-900 border border-zinc-800 rounded-2xl p-6 shadow-xl relative overflow-hidden">
      <div class="absolute -right-12 -top-12 w-44 h-44 bg-teal-500/10 rounded-full blur-3xl"></div>

      <div class="relative z-10 space-y-5">
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h3 class="text-lg font-semibold text-zinc-100 flex items-center gap-2">
              <mat-icon class="text-teal-400">auto_awesome</mat-icon> AI Productivity Coach
            </h3>
            <p class="text-sm text-zinc-400 mt-1">
              Guidance from your focus and streak trends. When Live AI is enabled, aggregated productivity metrics (never your name, email, or raw notes) are processed by OpenAI.
            </p>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <span class="px-3 py-1 rounded-full text-xs font-semibold border"
                  [class]="statusBadgeClass()">
              {{ statusBadgeLabel() }}
            </span>

            @if (db.coachMeta(); as meta) {
              @if (db.coachInsight()?.mode === 'ai') {
                <span class="px-3 py-1 rounded-full text-xs font-medium bg-zinc-800 text-zinc-300 border border-zinc-700">
                  {{ meta.cached ? 'Cached' : 'Newly Generated' }}
                </span>
              }
            }

            <button type="button"
                    (click)="onRefresh()"
                    [disabled]="refreshDisabled()"
                    class="px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors flex items-center gap-1.5"
                    [class]="refreshDisabled()
                      ? 'bg-zinc-800/60 text-zinc-500 border-zinc-800 cursor-not-allowed'
                      : 'bg-teal-500/15 hover:bg-teal-500/25 text-teal-200 border-teal-500/30'">
              <mat-icon class="text-sm" [class.animate-spin]="db.isCoachLoading()">refresh</mat-icon>
              {{ db.isCoachLoading() ? 'Generating...' : 'Refresh Insight' }}
            </button>
          </div>
        </div>

        @if (db.coachError(); as err) {
          <div class="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-100">
            {{ err.message }}
          </div>
        } @else if (hasNewerFocusData()) {
          <div class="rounded-xl border border-teal-500/20 bg-teal-500/10 px-4 py-2.5 text-xs text-teal-200">
            New focus data available — click Refresh Insight to update.
          </div>
        } @else if (quotaOrAvailabilityNotice(); as notice) {
          <div class="rounded-xl border border-zinc-800 bg-zinc-950/70 px-4 py-2.5 text-xs text-zinc-400">
            {{ notice }}
          </div>
        }

        @if (db.coachInsight(); as coach) {
          <div class="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-5">
            <p class="text-xl font-semibold text-white">{{ coach.headline }}</p>
            <p class="mt-2 text-sm leading-6 text-zinc-300">{{ coach.insight }}</p>
          </div>

          <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div class="rounded-xl border border-zinc-800 bg-zinc-950/60 p-4">
              <p class="text-xs font-semibold uppercase tracking-[0.2em] text-emerald-300 mb-3">Strengths</p>
              <div class="space-y-2">
                @for (item of coach.strengths; track item) {
                  <p class="text-sm text-zinc-200">{{ item }}</p>
                }
              </div>
            </div>

            <div class="rounded-xl border border-zinc-800 bg-zinc-950/60 p-4">
              <p class="text-xs font-semibold uppercase tracking-[0.2em] text-amber-300 mb-3">Risks</p>
              <div class="space-y-2">
                @for (item of coach.risks; track item) {
                  <p class="text-sm text-zinc-200">{{ item }}</p>
                }
              </div>
            </div>

            <div class="rounded-xl border border-zinc-800 bg-zinc-950/60 p-4">
              <p class="text-xs font-semibold uppercase tracking-[0.2em] text-cyan-300 mb-3">Actions</p>
              <div class="space-y-2">
                @for (item of coach.actions; track item) {
                  <p class="text-sm text-zinc-200">{{ item }}</p>
                }
              </div>
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-3 text-xs text-zinc-500 pt-1">
            <div class="flex items-center gap-2">
              <mat-icon class="text-sm">insights</mat-icon>
              <span>Confidence: {{ coach.confidence }}</span>
              @if (db.aiUsage()?.lastGeneratedAt || db.coachMeta()?.generatedAt; as genAt) {
                <span>· Last generated: {{ genAt | date:'short' }}</span>
              }
            </div>

            @if (db.aiUsage(); as usage) {
              <div class="flex flex-wrap items-center gap-3 text-zinc-400">
                <span>Daily generations left: <strong class="text-zinc-200">{{ usage.dailyRequestsRemaining }}/{{ usage.dailyRequestsLimit }}</strong></span>
                <span>Daily tokens: <strong class="text-zinc-200">{{ usage.dailyTokensUsed }}/{{ usage.dailyTokensLimit }}</strong></span>
                <span>Monthly tokens: <strong class="text-zinc-200">{{ usage.monthlyTokensUsed }}/{{ usage.monthlyTokensLimit }}</strong></span>
                <span>Resets (UTC): {{ usage.dailyResetAt | date:'MMM d, HH:mm' }} / {{ usage.monthlyResetAt | date:'MMM d' }}</span>
              </div>
            }
          </div>
        } @else {
          <div class="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-5 text-sm text-zinc-400">
            {{ db.isCoachLoading() ? 'Loading AI Coach insight...' : 'Coach insights will appear after your backend sync completes.' }}
          </div>
        }
      </div>
    </div>
  `
})
export class CoachPanelComponent implements OnInit {
  db = inject(DbService);

  ngOnInit() {
    void this.db.loadCoachIfNeeded();
  }

  onRefresh() {
    void this.db.refreshCoach();
  }

  refreshDisabled = computed(() => {
    if (this.db.isCoachLoading()) return true;
    const usage = this.db.aiUsage();
    if (!usage) return false;
    return (
      !usage.aiEnabled ||
      !usage.entitled ||
      usage.dailyRequestsRemaining <= 0 ||
      usage.dailyTokensRemaining <= 0 ||
      usage.monthlyTokensRemaining <= 0
    );
  });

  statusBadgeLabel = computed(() => {
    const usage = this.db.aiUsage();
    const coach = this.db.coachInsight();
    if (usage && !usage.aiEnabled) return 'AI Disabled (Rule-Based)';
    if (usage && !usage.entitled) return 'Entitlement Required';
    if (usage && (usage.dailyRequestsRemaining <= 0 || usage.dailyTokensRemaining <= 0 || usage.monthlyTokensRemaining <= 0)) {
      return 'Quota Exhausted (Rule-Based)';
    }
    if (this.db.coachMeta()?.fallbackReason === 'PROVIDER_UNAVAILABLE') {
      return 'Provider Unavailable (Rule-Based)';
    }
    return coach?.mode === 'ai' ? 'Live AI' : 'Rule-Based';
  });

  statusBadgeClass = computed(() => {
    const coach = this.db.coachInsight();
    if (coach?.mode === 'ai') {
      return 'bg-teal-500/10 text-teal-200 border-teal-500/20';
    }
    return 'bg-zinc-800 text-zinc-300 border-zinc-700';
  });

  quotaOrAvailabilityNotice = computed(() => {
    const usage = this.db.aiUsage();
    if (!usage) return null;
    if (!usage.aiEnabled) {
      return 'Live AI generation is currently disabled by server configuration. Showing rule-based coaching.';
    }
    if (!usage.entitled) {
      return 'Live AI Coach requires an active entitlement. Showing rule-based coaching.';
    }
    if (usage.dailyRequestsRemaining <= 0 || usage.dailyTokensRemaining <= 0) {
      return `Daily AI quota reached. Resets at ${new Date(usage.dailyResetAt).toUTCString()}. Showing rule-based coaching.`;
    }
    if (usage.monthlyTokensRemaining <= 0) {
      return `Monthly AI token quota reached. Resets at ${new Date(usage.monthlyResetAt).toUTCString()}. Showing rule-based coaching.`;
    }
    return null;
  });

  hasNewerFocusData = computed(() => {
    if (this.db.isCoachLoading()) return false;
    const generatedAt = this.db.coachMeta()?.generatedAt || this.db.aiUsage()?.lastGeneratedAt;
    if (!generatedAt) return false;
    const generatedMs = Date.parse(generatedAt);
    if (!Number.isFinite(generatedMs)) return false;

    return this.db.focusSessions().some((session) => {
      if (!session.endTime) return false;
      const endMs = new Date(session.endTime as string).getTime();
      return Number.isFinite(endMs) && endMs > generatedMs;
    });
  });
}
