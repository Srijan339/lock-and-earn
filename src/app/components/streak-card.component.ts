import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatIconModule } from '@angular/material/icon';
import { DbService } from '../services/db.service';

@Component({
  selector: 'app-streak-card',
  standalone: true,
  imports: [CommonModule, MatIconModule],
  template: `
    <div class="bg-zinc-900 border border-zinc-800 rounded-2xl p-6 shadow-xl relative overflow-hidden group">
      <div class="absolute -right-10 -top-10 w-40 h-40 bg-amber-500/10 rounded-full blur-3xl group-hover:bg-amber-500/20 transition-all duration-500"></div>
      
      <div class="flex items-center gap-4 mb-6 relative z-10">
        <div class="w-12 h-12 bg-amber-500/10 rounded-xl flex items-center justify-center border border-amber-500/20">
          <mat-icon class="text-amber-500 text-2xl">local_fire_department</mat-icon>
        </div>
        <div>
          <h3 class="text-lg font-semibold text-zinc-100">Current Streak</h3>
          <p class="text-sm text-zinc-400">Keep the momentum going</p>
        </div>
      </div>

      <div class="flex items-end gap-2 mb-6 relative z-10">
        <span class="text-5xl font-bold text-zinc-100 tracking-tighter">{{ db.userProfile()?.currentStreak || 0 }}</span>
        <span class="text-lg font-medium text-zinc-500 mb-1">days</span>
      </div>

      <div class="flex items-center justify-between pt-4 border-t border-zinc-800/50 relative z-10">
        <div class="flex items-center gap-2">
          <mat-icon class="text-zinc-500 text-sm">emoji_events</mat-icon>
          <span class="text-sm text-zinc-400">Best Streak</span>
        </div>
        <span class="text-sm font-semibold text-zinc-100">{{ db.userProfile()?.bestStreak || 0 }} days</span>
      </div>
    </div>
  `
})
export class StreakCardComponent {
  db = inject(DbService);
}
