import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AnalyticsPanelComponent, formatLocalDateKey } from './analytics-panel.component';
import { DbService, type FocusSession } from '../services/db.service';
import type { ApiAnalyticsSummary } from '../services/api.service';

describe('AnalyticsPanelComponent visuals & empty states', () => {
  let summarySig: ReturnType<typeof signal<ApiAnalyticsSummary | null>>;
  let sessionsSig: ReturnType<typeof signal<FocusSession[]>>;

  beforeEach(() => {
    summarySig = signal<ApiAnalyticsSummary | null>(null);
    sessionsSig = signal<FocusSession[]>([]);

    TestBed.configureTestingModule({
      imports: [AnalyticsPanelComponent],
      providers: [
        {
          provide: DbService,
          useValue: {
            analyticsSummary: summarySig,
            focusSessions: sessionsSig
          }
        }
      ]
    });
  });

  it('1-3: renders visible zero-minute bars, helpful empty state, and omits null bestFocusWindow', () => {
    summarySig.set({
      totalMinutes: 0,
      attemptedMinutes: 60,
      totalSessions: 1,
      completedSessions: 0,
      completionRate: 0,
      focusDays: [],
      bestFocusWindow: null,
      heatmap: [],
      disciplineHistory: []
    });

    const fixture = TestBed.createComponent(AnalyticsPanelComponent);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;

    expect(el.textContent).toContain('No completed focus sessions yet.');
    expect(el.textContent).toContain('60m attempted');
    expect(el.textContent).not.toContain('Best Window:');
    expect(el.querySelectorAll('.min-h-\\[4px\\]').length).toBe(7);
  });

  it('displays bestFocusWindow and proportional bar when completed sessions exist', () => {
    const todayKey = formatLocalDateKey(new Date());
    summarySig.set({
      totalMinutes: 50,
      attemptedMinutes: 50,
      totalSessions: 2,
      completedSessions: 2,
      completionRate: 1,
      focusDays: [{ date: todayKey, totalMinutes: 50, completedSessions: 2, totalSessions: 2 }],
      bestFocusWindow: { hour: 9, sessions: 2, minutes: 50 },
      heatmap: [],
      disciplineHistory: []
    });

    const fixture = TestBed.createComponent(AnalyticsPanelComponent);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;

    expect(el.textContent).toContain('Best Window: 09:00–10:00');
    expect(el.textContent).not.toContain('No completed focus sessions yet.');
    expect(el.querySelectorAll('.bg-gradient-to-t').length).toBe(1);
  });
});
