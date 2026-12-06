import { Component, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { DbService } from '../services/db.service';
import { AuthService } from '../services/auth.service';
import { formatLocalDateKey } from './analytics-panel.component';

@Component({
  selector: 'app-mission-panel',
  standalone: true,
  imports: [CommonModule, FormsModule, MatIconModule],
  template: `
    <div class="bg-zinc-900 border border-zinc-800 rounded-2xl p-6 shadow-xl relative overflow-hidden group h-full flex flex-col">
      <div class="flex justify-between items-center mb-6">
        <div>
          <h3 class="text-lg font-semibold text-zinc-100 flex items-center gap-2">
            <mat-icon class="text-blue-400">task_alt</mat-icon> Daily Missions
          </h3>
          <p class="text-sm text-zinc-400 mt-1">Complete 3 key tasks today.</p>
        </div>
        <div class="w-12 h-12 rounded-full border-4 flex items-center justify-center text-xs font-bold"
             [ngClass]="{
               'border-blue-500 text-blue-400': completionRate() === 100,
               'border-zinc-700 text-zinc-300': completionRate() < 100
             }">
          {{ completionRate() }}%
        </div>
      </div>

      @if (missionError()) {
        <div class="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
          {{ missionError() }}
        </div>
      }

      <div class="flex-1 space-y-3">
        @for (mission of todayMissions(); track mission.id) {
          <button type="button"
                  role="checkbox"
                  [attr.aria-checked]="mission.completed"
                  [attr.aria-label]="'Toggle mission: ' + mission.missionText"
                  [disabled]="togglingIds().has(mission.id!)"
                  (click)="toggleMission(mission.id!, mission.completed)"
                  class="w-full text-left flex items-center gap-3 p-3 min-h-[44px] rounded-xl border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/70 disabled:opacity-60 disabled:cursor-wait"
                  [ngClass]="{'bg-blue-500/10 border-blue-500/30': mission.completed, 'bg-zinc-950 border-zinc-800 hover:border-zinc-700': !mission.completed}">
            <span class="w-5 h-5 shrink-0 rounded border flex items-center justify-center transition-colors"
                  [ngClass]="{'bg-blue-500 border-blue-500': mission.completed, 'border-zinc-500': !mission.completed}">
              @if (mission.completed) {
                <mat-icon class="text-white text-sm" style="font-size: 14px; width: 14px; height: 14px;">check</mat-icon>
              }
            </span>
            <span class="text-sm font-medium transition-colors"
                  [ngClass]="{'text-blue-200 line-through opacity-75': mission.completed, 'text-zinc-200': !mission.completed}">
              {{ mission.missionText }}
            </span>
          </button>
        }

        @if (todayMissions().length < 3) {
          <div class="mt-4">
            @if (isAdding()) {
              <div class="flex flex-wrap sm:flex-nowrap gap-2">
                <input type="text"
                       [(ngModel)]="newMissionText"
                       aria-label="New daily mission"
                       placeholder="Enter mission..."
                       class="flex-1 min-w-0 bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 min-h-[44px] text-sm text-zinc-100 focus:outline-none focus:border-blue-500/50 focus-visible:ring-2 focus-visible:ring-blue-400/70"
                       (keyup.enter)="addMission()" />
                <button type="button" (click)="addMission()" aria-label="Save daily mission" class="bg-blue-500 hover:bg-blue-400 text-white px-4 py-2 min-h-[44px] rounded-lg text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/70">Add</button>
                <button type="button" (click)="isAdding.set(false)" aria-label="Cancel adding mission" class="bg-zinc-800 hover:bg-zinc-700 text-zinc-300 px-3 py-2 min-h-[44px] rounded-lg text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-500">Cancel</button>
              </div>
            } @else {
              <button type="button"
                      (click)="isAdding.set(true)"
                      aria-label="Add daily mission"
                      class="w-full py-3 min-h-[44px] border border-dashed border-zinc-700 rounded-xl text-sm font-medium text-zinc-400 hover:text-zinc-200 hover:border-zinc-500 transition-colors flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/70">
                <mat-icon class="text-sm">add</mat-icon> Add Mission
              </button>
            }
          </div>
        }
      </div>
    </div>
  `
})
export class MissionPanelComponent {
  db = inject(DbService);
  auth = inject(AuthService);

  isAdding = signal(false);
  newMissionText = signal('');
  missionError = signal<string | null>(null);
  togglingIds = signal<Set<string>>(new Set());

  todayDateKey(): string {
    return formatLocalDateKey(new Date());
  }

  todayMissions = computed(() => {
    const today = this.todayDateKey();
    return this.db.dailyMissions().filter((mission) => mission.date === today);
  });

  completionRate = computed(() => {
    const missions = this.todayMissions();
    if (missions.length === 0) return 0;
    const completed = missions.filter(m => m.completed).length;
    return Math.round((completed / missions.length) * 100);
  });

  async addMission() {
    const text = this.newMissionText().trim();
    if (!text || this.todayMissions().length >= 3) return;

    const user = this.auth.user();
    if (!user) {
      this.missionError.set('Sign in to add a daily mission.');
      return;
    }

    this.missionError.set(null);
    try {
      await this.db.addDailyMission({
        userId: user.uid,
        missionText: text,
        completed: false,
        date: this.todayDateKey()
      });
      this.newMissionText.set('');
      this.isAdding.set(false);
    } catch (error) {
      console.error('Failed to add mission', error);
      this.missionError.set('Could not save mission. Please try again.');
    }
  }

  async toggleMission(id: string, currentStatus: boolean) {
    if (this.togglingIds().has(id)) return;
    const nextSet = new Set(this.togglingIds());
    nextSet.add(id);
    this.togglingIds.set(nextSet);

    this.missionError.set(null);
    try {
      await this.db.updateDailyMission(id, !currentStatus);
    } catch (error) {
      console.error('Failed to toggle mission', error);
      this.missionError.set('Could not update mission status. Please try again.');
    } finally {
      const cleaned = new Set(this.togglingIds());
      cleaned.delete(id);
      this.togglingIds.set(cleaned);
    }
  }
}
