import { Component, computed, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatIconModule } from '@angular/material/icon';
import { DbService, type FocusSession } from '../services/db.service';
import { AuthService } from '../services/auth.service';

export function formatSessionTimestamp(value: Date | string | undefined | null): string {
  if (!value) return 'Unknown time';
  const dt = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(dt.getTime())) {
    return 'Unknown time';
  }
  return dt.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

@Component({
  selector: 'app-session-history-panel',
  standalone: true,
  imports: [CommonModule, MatIconModule],
  template: `
    <section aria-label="Recent focus sessions" class="bg-zinc-900 border border-zinc-800 rounded-2xl p-6 shadow-xl">
      <div class="flex flex-wrap items-center justify-between gap-2 mb-5">
        <div>
          <h3 class="text-lg font-semibold text-zinc-100 flex items-center gap-2">
            <mat-icon class="text-emerald-400">history</mat-icon> Recent Focus Sessions
          </h3>
          <p class="text-sm text-zinc-400 mt-1">Latest 5 completed and stopped sessions in your local time.</p>
        </div>
      </div>

      @if (recentSessions().length === 0) {
        <div class="rounded-xl border border-zinc-800 bg-zinc-950/70 px-4 py-4 text-sm text-zinc-400">
          No focus sessions recorded yet. Start your first Monk Mode block on the Dashboard to see your history here.
        </div>
      } @else {
        <div class="space-y-3">
          @for (session of recentSessions(); track session.id || session.startTime) {
            <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950/70 px-4 py-3">
              <div class="min-w-0">
                <p class="text-sm font-medium text-zinc-100">
                  {{ session.durationMinutes }}m Focus
                  <span class="text-xs text-zinc-400 font-normal">· Mode: {{ session.mode }}</span>
                </p>
                <p class="text-xs text-zinc-400 mt-0.5">{{ formatTime(session.startTime) }}</p>
              </div>

              <div class="flex items-center gap-2 shrink-0">
                <span class="text-xs text-zinc-400">
                  {{ session.distractionCount || 0 }} {{ (session.distractionCount || 0) === 1 ? 'distraction' : 'distractions' }}
                </span>
                <span class="px-2.5 py-1 rounded-full text-xs font-semibold border"
                      [ngClass]="statusClass(session)">
                  {{ statusLabel(session) }}
                </span>
              </div>
            </div>
          }
        </div>
      }
    </section>
  `
})
export class SessionHistoryPanelComponent {
  db = inject(DbService);
  auth = inject(AuthService);

  recentSessions = computed(() => {
    const uid = this.auth.user()?.uid;
    const list = this.db
      .focusSessions()
      .filter((s) => !uid || s.userId === uid)
      .slice()
      .sort((a, b) => {
        const ta = new Date(a.startTime as string).getTime();
        const tb = new Date(b.startTime as string).getTime();
        return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
      });
    return list.slice(0, 5);
  });

  formatTime(value: Date | string): string {
    return formatSessionTimestamp(value);
  }

  statusLabel(session: FocusSession): string {
    if (!session.endTime) return 'In Progress';
    return session.completed ? 'Completed' : 'Stopped';
  }

  statusClass(session: FocusSession): string {
    if (!session.endTime) {
      return 'bg-zinc-800 text-zinc-300 border-zinc-700';
    }
    return session.completed
      ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/20'
      : 'bg-amber-500/10 text-amber-200 border-amber-500/20';
  }
}
