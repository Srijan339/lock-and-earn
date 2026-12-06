import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { SessionHistoryPanelComponent, formatSessionTimestamp } from './session-history-panel.component';
import { DbService, type FocusSession } from '../services/db.service';
import { AuthService } from '../services/auth.service';

describe('SessionHistoryPanelComponent', () => {
  let sessionsSig: ReturnType<typeof signal<FocusSession[]>>;

  beforeEach(() => {
    sessionsSig = signal<FocusSession[]>([]);
    TestBed.configureTestingModule({
      imports: [SessionHistoryPanelComponent],
      providers: [
        { provide: AuthService, useValue: { user: signal({ uid: 'user-a' }) } },
        { provide: DbService, useValue: { focusSessions: sessionsSig } }
      ]
    });
  });

  it('shows empty state when no sessions exist and handles invalid timestamps safely', () => {
    const fixture = TestBed.createComponent(SessionHistoryPanelComponent);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('No focus sessions recorded yet.');
    expect(formatSessionTimestamp('not-a-date')).toBe('Unknown time');
    expect(formatSessionTimestamp(null)).toBe('Unknown time');
  });

  it('displays latest 5 sessions newest-first for authenticated user only', () => {
    sessionsSig.set([
      { id: 'other', userId: 'user-b', durationMinutes: 60, mode: '60', startTime: '2026-01-20T12:00:00Z', endTime: '2026-01-20T13:00:00Z', completed: true, distractionCount: 0 },
      { id: 's1', userId: 'user-a', durationMinutes: 25, mode: '25', startTime: '2026-01-10T10:00:00Z', endTime: '2026-01-10T10:25:00Z', completed: true, distractionCount: 0 },
      { id: 's2', userId: 'user-a', durationMinutes: 25, mode: '25', startTime: '2026-01-11T10:00:00Z', endTime: '2026-01-11T10:05:00Z', completed: false, distractionCount: 2 },
      { id: 's3', userId: 'user-a', durationMinutes: 60, mode: '60', startTime: '2026-01-12T10:00:00Z', endTime: '2026-01-12T11:00:00Z', completed: true, distractionCount: 1 },
      { id: 's4', userId: 'user-a', durationMinutes: 25, mode: '25', startTime: '2026-01-13T10:00:00Z', endTime: '2026-01-13T10:25:00Z', completed: true, distractionCount: 0 },
      { id: 's5', userId: 'user-a', durationMinutes: 25, mode: '25', startTime: '2026-01-14T10:00:00Z', endTime: '2026-01-14T10:25:00Z', completed: true, distractionCount: 0 },
      { id: 's6', userId: 'user-a', durationMinutes: 60, mode: '60', startTime: '2026-01-15T10:00:00Z', endTime: null, completed: false, distractionCount: 0 }
    ]);

    const fixture = TestBed.createComponent(SessionHistoryPanelComponent);
    fixture.detectChanges();
    const recent = fixture.componentInstance.recentSessions();

    expect(recent.length).toBe(5);
    expect(recent.map((s) => s.id)).toEqual(['s6', 's5', 's4', 's3', 's2']);
    expect(fixture.nativeElement.textContent).toContain('In Progress');
    expect(fixture.nativeElement.textContent).toContain('Completed');
    expect(fixture.nativeElement.textContent).toContain('Stopped');
    expect(fixture.nativeElement.textContent).toContain('2 distractions');
  });
});
