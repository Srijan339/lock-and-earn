import { Component, inject, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatIconModule } from '@angular/material/icon';
import { DbService } from '../services/db.service';

export function formatLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

@Component({
  selector: 'app-analytics-panel',
  standalone: true,
  imports: [CommonModule, MatIconModule],
  template: `
    <div class="bg-zinc-900 border border-zinc-800 rounded-2xl p-6 shadow-xl relative overflow-hidden group">
      <div class="flex flex-wrap justify-between items-start gap-4 mb-6">
        <div>
          <h3 class="text-lg font-semibold text-zinc-100 flex items-center gap-2">
            <mat-icon class="text-purple-400">bar_chart</mat-icon> Weekly Focus Analytics
          </h3>
          <p class="text-sm text-zinc-400 mt-1">Completed focus minutes per day (local timezone).</p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          @if (bestWindowLabel(); as bestWindow) {
            <div class="bg-zinc-800/80 border border-zinc-700 px-3 py-1.5 rounded-xl text-xs font-medium text-zinc-200">
              Best Window: <span class="text-purple-300 font-semibold">{{ bestWindow }}</span>
            </div>
          }
          <div class="bg-zinc-800 px-4 py-2 rounded-xl flex items-center gap-2">
            <span class="text-sm font-medium text-zinc-300">Completed:</span>
            <span class="text-lg font-bold text-purple-400">{{ totalMinutes() }}m</span>
            @if (attemptedMinutes() > totalMinutes()) {
              <span class="text-xs text-zinc-400">({{ attemptedMinutes() }}m attempted)</span>
            }
          </div>
        </div>
      </div>

      @if (totalMinutes() === 0) {
        <div class="mb-4 rounded-xl border border-zinc-800 bg-zinc-950/70 px-4 py-3 text-xs text-zinc-300">
          No completed focus sessions yet. Complete an Active Recall exercise and finish a 25m or 60m Monk Mode block to populate your weekly chart.
        </div>
      }

      <div class="h-48 flex items-end gap-2 sm:gap-4 mt-4">
        @for (day of chartData(); track day.dateStr) {
          <div class="flex-1 h-full flex flex-col items-center justify-end gap-2 group/bar">
            <div class="w-full flex-1 flex items-end">
              <div class="w-full rounded-t-lg relative overflow-visible transition-all duration-300"
                   [ngClass]="day.minutes > 0 ? 'bg-gradient-to-t from-purple-600 to-purple-400' : 'bg-zinc-800 min-h-[4px]'"
                   [style.height.%]="day.minutes > 0 ? day.percentage : 0"
                   [style.minHeight.px]="day.minutes > 0 ? 8 : 4">
                <div class="absolute -top-9 left-1/2 -translate-x-1/2 bg-zinc-950 border border-zinc-800 text-xs font-medium text-zinc-100 px-2 py-1 rounded shadow-lg opacity-0 group-hover/bar:opacity-100 transition-opacity whitespace-nowrap z-20 pointer-events-none">
                  {{ day.minutes }} mins
                </div>
              </div>
            </div>
            <span class="text-xs font-medium text-zinc-400 uppercase">{{ day.label }}</span>
          </div>
        }
      </div>
    </div>
  `
})
export class AnalyticsPanelComponent {
  db = inject(DbService);

  totalMinutes = computed(() => {
    const backendSummary = this.db.analyticsSummary();
    if (backendSummary) {
      return backendSummary.totalMinutes;
    }

    return this.db.focusSessions()
      .filter(s => s.completed)
      .reduce((acc, curr) => acc + curr.durationMinutes, 0);
  });

  attemptedMinutes = computed(() => {
    const backendSummary = this.db.analyticsSummary();
    if (backendSummary && typeof backendSummary.attemptedMinutes === 'number') {
      return backendSummary.attemptedMinutes;
    }

    return this.db.focusSessions()
      .reduce((acc, curr) => acc + curr.durationMinutes, 0);
  });

  bestWindowLabel = computed(() => {
    const win = this.db.analyticsSummary()?.bestFocusWindow;
    if (!win || win.sessions <= 0 || win.minutes <= 0) {
      return null;
    }
    const startHour = String(win.hour).padStart(2, '0');
    const endHour = String((win.hour + 1) % 24).padStart(2, '0');
    return `${startHour}:00–${endHour}:00`;
  });

  chartData = computed(() => {
    const backendSummary = this.db.analyticsSummary();
    if (backendSummary) {
      const days = [];
      for (let i = 6; i >= 0; i--) {
        const d = new Date();
        d.setDate(d.getDate() - i);
        const dateStr = formatLocalDateKey(d);
        const found = backendSummary.focusDays.find(day => day.date === dateStr);
        days.push({
          dateStr,
          label: d.toLocaleDateString('en-US', { weekday: 'short' }),
          minutes: found?.totalMinutes || 0,
          percentage: 0
        });
      }

      const maxMinutes = Math.max(...days.map(d => d.minutes), 60);
      days.forEach(d => {
        d.percentage = d.minutes > 0 ? Math.max(8, Math.round((d.minutes / maxMinutes) * 100)) : 0;
      });
      return days;
    }

    const sessions = this.db.focusSessions().filter(s => s.completed);
    const days: { dateStr: string, label: string, minutes: number, percentage: number }[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      days.push({
        dateStr: formatLocalDateKey(d),
        label: d.toLocaleDateString('en-US', { weekday: 'short' }),
        minutes: 0,
        percentage: 0
      });
    }

    sessions.forEach(s => {
      let dateStr = '';
      if (s.startTime && typeof (s.startTime as unknown as { toDate: () => Date }).toDate === 'function') {
        dateStr = formatLocalDateKey((s.startTime as unknown as { toDate: () => Date }).toDate());
      } else {
        dateStr = formatLocalDateKey(new Date(s.startTime as unknown as string));
      }
      const day = days.find(d => d.dateStr === dateStr);
      if (day) {
        day.minutes += s.durationMinutes;
      }
    });

    const maxMinutes = Math.max(...days.map(d => d.minutes), 60);
    days.forEach(d => {
      d.percentage = d.minutes > 0 ? Math.max(8, Math.round((d.minutes / maxMinutes) * 100)) : 0;
    });

    return days;
  });
}
