import { Component, EventEmitter, Output, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { DbService } from '../services/db.service';
import { AuthService } from '../services/auth.service';

@Component({
  selector: 'app-recall-box',
  standalone: true,
  imports: [CommonModule, FormsModule, MatIconModule],
  template: `
    <div class="bg-zinc-900 border border-zinc-800 rounded-2xl p-6 shadow-xl relative overflow-hidden group transition-all duration-300 hover:border-zinc-700">
      <div class="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-emerald-500 to-teal-400 opacity-50"></div>
      
      <div class="flex justify-between items-start mb-4">
        <div>
          <h3 class="text-lg font-semibold text-zinc-100 flex items-center gap-2">
            <mat-icon class="text-emerald-400">psychology</mat-icon> Active Recall
          </h3>
          <p class="text-sm text-zinc-400 mt-1">Write 100+ words to unlock Monk Mode.</p>
        </div>
        <div class="bg-zinc-800 px-3 py-1 rounded-full text-xs font-medium flex items-center gap-1"
             [ngClass]="{'text-emerald-400': wordCount() >= 100, 'text-red-400': wordCount() < 100}">
          {{ wordCount() }} / 100 words
        </div>
      </div>

      <div class="mb-4">
        <input type="text" [(ngModel)]="task" placeholder="What are you focusing on?" 
               class="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-4 py-3 text-sm text-zinc-100 focus:outline-none focus:border-emerald-500/50 focus:ring-1 focus:ring-emerald-500/50 transition-all mb-3" />
        
        <textarea [(ngModel)]="text" (input)="updateWordCount()" rows="5"
                  placeholder="Explain what you learned or plan to do like you're teaching someone else..."
                  class="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-4 py-3 text-sm text-zinc-100 focus:outline-none focus:border-emerald-500/50 focus:ring-1 focus:ring-emerald-500/50 transition-all resize-none"></textarea>
      </div>

      <div class="w-full bg-zinc-800 rounded-full h-1.5 mb-4 overflow-hidden">
        <div class="bg-emerald-500 h-1.5 rounded-full transition-all duration-500 ease-out"
             [style.width.%]="progress()"></div>
      </div>

      @if (unlockError()) {
        <div class="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-200">
          {{ unlockError() }}
        </div>
      }

      <button type="button"
              (click)="unlock()" 
              [disabled]="wordCount() < 100 || isUnlocking()"
              class="w-full py-3 px-4 rounded-xl font-semibold flex items-center justify-center gap-2 transition-all duration-300"
              [ngClass]="{
                'bg-emerald-500 hover:bg-emerald-400 text-zinc-950 shadow-[0_0_20px_rgba(16,185,129,0.3)]': wordCount() >= 100 && !isUnlocking(),
                'bg-zinc-800 text-zinc-500 cursor-not-allowed': wordCount() < 100 || isUnlocking()
              }">
        @if (isUnlocking()) {
          <mat-icon class="animate-spin">refresh</mat-icon> Unlocking...
        } @else {
          <mat-icon>{{ wordCount() >= 100 ? 'lock_open' : 'lock' }}</mat-icon> 
          {{ wordCount() >= 100 ? 'Unlock Monk Mode' : 'Write more to unlock' }}
        }
      </button>
    </div>
  `
})
export class RecallBoxComponent {
  @Output() unlocked = new EventEmitter<void>();
  
  db = inject(DbService);
  auth = inject(AuthService);

  task = signal('');
  text = signal('');
  wordCount = signal(0);
  isUnlocking = signal(false);
  unlockError = signal<string | null>(null);

  progress = computed(() => Math.min((this.wordCount() / 100) * 100, 100));

  updateWordCount() {
    const words = this.text().trim().split(/\s+/).filter(w => w.length > 0);
    this.wordCount.set(words.length);
    if (this.unlockError()) {
      this.unlockError.set(null);
    }
  }

  async unlock() {
    if (this.wordCount() < 100 || this.isUnlocking()) return;

    const user = this.auth.user();
    if (!user) {
      this.unlockError.set('Sign in to unlock Monk Mode.');
      return;
    }

    this.unlockError.set(null);
    this.isUnlocking.set(true);

    try {
      await this.db.addUnlockSession({
        userId: user.uid,
        taskDescription: this.task(),
        recallText: this.text(),
        wordCount: this.wordCount(),
        timestamp: new Date(),
        success: true,
        timeSpent: 0
      });

      this.unlocked.emit();
      this.text.set('');
      this.task.set('');
      this.wordCount.set(0);
    } catch (error) {
      console.error('Failed to unlock', error);
      this.unlockError.set('Unable to verify Active Recall right now. Please try again.');
    } finally {
      this.isUnlocking.set(false);
    }
  }
}
