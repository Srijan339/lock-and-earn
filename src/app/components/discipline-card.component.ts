import { Component, inject, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatIconModule } from '@angular/material/icon';
import { DbService } from '../services/db.service';

@Component({
  selector: 'app-discipline-card',
  standalone: true,
  imports: [CommonModule, MatIconModule],
  template: `
    <div class="bg-zinc-900 border border-zinc-800 rounded-2xl p-6 shadow-xl relative overflow-hidden group">
      <div class="absolute -right-10 -top-10 w-40 h-40 bg-indigo-500/10 rounded-full blur-3xl group-hover:bg-indigo-500/20 transition-all duration-500"></div>
      
      <div class="flex items-center gap-4 mb-6 relative z-10">
        <div class="w-12 h-12 bg-indigo-500/10 rounded-xl flex items-center justify-center border border-indigo-500/20">
          <mat-icon class="text-indigo-500 text-2xl">fitness_center</mat-icon>
        </div>
        <div>
          <h3 class="text-lg font-semibold text-zinc-100">Discipline Score</h3>
          <p class="text-sm text-zinc-400">Level {{ numericLevel() }} • {{ levelLabel() }}</p>
        </div>
      </div>

      <div class="flex items-end gap-2 mb-6 relative z-10">
        <span class="text-5xl font-bold text-zinc-100 tracking-tighter">{{ db.userProfile()?.disciplineScore || 0 }}</span>
        <span class="text-lg font-medium text-zinc-500 mb-1">score</span>
      </div>

      <div class="pt-4 border-t border-zinc-800/50 relative z-10">
        <div class="flex items-center justify-between mb-2">
          <span class="text-xs text-zinc-400">Progress to next level</span>
          <span class="text-xs font-medium text-indigo-400">{{ progress() }}%</span>
        </div>
        <div class="w-full bg-zinc-800 rounded-full h-1.5 overflow-hidden">
          <div class="bg-indigo-500 h-1.5 rounded-full transition-all duration-500 ease-out"
               [style.width.%]="progress()"></div>
        </div>
      </div>
    </div>
  `
})
export class DisciplineCardComponent {
  db = inject(DbService);

  numericLevel = computed(() => {
    return this.db.userProfile()?.level || 1;
  });

  levelLabel = computed(() => {
    const level = this.numericLevel();
    if (level <= 3) return 'Beginner';
    if (level <= 6) return 'Monk';
    return 'Elite';
  });

  progress = computed(() => {
    const xp = this.db.userProfile()?.xp || 0;
    const level = this.numericLevel();
    const currentLevelFloor = Math.pow(Math.max(0, level - 1), 2) * 120;
    const nextLevelFloor = Math.pow(level, 2) * 120;
    const span = Math.max(1, nextLevelFloor - currentLevelFloor);
    return Math.min(100, Math.round(((xp - currentLevelFloor) / span) * 100));
  });
}
