import {
  AfterViewInit,
  Component,
  ElementRef,
  EventEmitter,
  HostListener,
  OnDestroy,
  OnInit,
  Output,
  ViewChild
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatIconModule } from '@angular/material/icon';

@Component({
  selector: 'app-distraction-modal',
  standalone: true,
  imports: [CommonModule, MatIconModule],
  template: `
    <div class="fixed inset-0 bg-zinc-950/90 backdrop-blur-md z-50 flex items-center justify-center p-6"
         role="dialog"
         aria-modal="true"
         aria-labelledby="distraction-modal-title">
      <div class="bg-zinc-900 border border-zinc-800 rounded-2xl p-8 max-w-md w-full text-center shadow-2xl">
        <div class="w-20 h-20 bg-red-500/10 rounded-full flex items-center justify-center mx-auto mb-6">
          <mat-icon class="text-red-500 text-4xl">warning_amber</mat-icon>
        </div>
        <h2 id="distraction-modal-title" class="text-2xl font-bold text-zinc-100 mb-2">Are you escaping or improving?</h2>
        <p class="text-zinc-400 mb-8">We noticed you've been inactive. Stay focused on your goals.</p>

        <div class="flex flex-col gap-3">
          <button #continueBtn
                  type="button"
                  (click)="continue.emit()"
                  class="w-full min-h-[44px] bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold py-3 px-4 rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300">
            Continue Focus
          </button>
          <button #dismissBtn
                  type="button"
                  (click)="takeBreak.emit()"
                  class="w-full min-h-[44px] bg-zinc-800 hover:bg-zinc-700 text-zinc-100 font-semibold py-3 px-4 rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400">
            Pause &amp; Dismiss
          </button>
        </div>
      </div>
    </div>
  `
})
export class DistractionModalComponent implements OnInit, AfterViewInit, OnDestroy {
  @Output() continue = new EventEmitter<void>();
  @Output() takeBreak = new EventEmitter<void>();

  @ViewChild('continueBtn') continueBtn?: ElementRef<HTMLButtonElement>;
  @ViewChild('dismissBtn') dismissBtn?: ElementRef<HTMLButtonElement>;

  private previouslyFocused: HTMLElement | null = null;

  ngOnInit() {
    if (typeof document !== 'undefined') {
      this.previouslyFocused = document.activeElement as HTMLElement | null;
    }
  }

  ngAfterViewInit() {
    this.continueBtn?.nativeElement?.focus();
  }

  ngOnDestroy() {
    if (this.previouslyFocused && typeof this.previouslyFocused.focus === 'function') {
      this.previouslyFocused.focus();
    }
  }

  @HostListener('document:keydown', ['$event'])
  onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      this.continue.emit();
      return;
    }

    if (event.key === 'Tab') {
      const first = this.continueBtn?.nativeElement;
      const last = this.dismissBtn?.nativeElement;
      if (!first || !last) return;

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      } else if (document.activeElement !== first && document.activeElement !== last) {
        event.preventDefault();
        first.focus();
      }
    }
  }
}
