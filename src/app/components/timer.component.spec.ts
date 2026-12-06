import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { vi } from 'vitest';
import { TimerComponent } from './timer.component';
import { DbService, type FocusSession } from '../services/db.service';
import { AuthService } from '../services/auth.service';

describe('TimerComponent reliability', () => {
  let focusSessionsSig: ReturnType<typeof signal<FocusSession[]>>;
  let addFocusSessionSpy: ReturnType<typeof vi.fn>;
  let updateFocusSessionSpy: ReturnType<typeof vi.fn>;
  let userSig: ReturnType<typeof signal<{ uid: string } | null>>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-15T10:00:00.000Z'));

    focusSessionsSig = signal<FocusSession[]>([]);
    userSig = signal<{ uid: string } | null>({ uid: 'user-a' });
    addFocusSessionSpy = vi.fn().mockResolvedValue({ id: 'sess-1' });
    updateFocusSessionSpy = vi.fn().mockResolvedValue({ session: { id: 'sess-1', completed: true } });

    TestBed.configureTestingModule({
      imports: [TimerComponent],
      providers: [
        { provide: AuthService, useValue: { user: userSig } },
        {
          provide: DbService,
          useValue: {
            focusSessions: focusSessionsSig,
            addFocusSession: addFocusSessionSpy,
            updateFocusSession: updateFocusSessionSpy
          }
        }
      ]
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('1-3: uses wall-clock time, handles 60s tab switch via visibilitychange, and ignores delayed ticks', async () => {
    const fixture = TestBed.createComponent(TimerComponent);
    const comp = fixture.componentInstance;
    comp.isUnlocked = true;
    fixture.detectChanges();

    await comp.startTimer();
    expect(comp.timeLeft()).toBe(25 * 60);

    // Simulate 60s passing while backgrounded without interval ticks
    vi.setSystemTime(new Date('2026-01-15T10:01:00.000Z'));
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));

    expect(comp.timeLeft()).toBe(24 * 60);

    // Simulate another 40s jump -> wall-clock sync still yields exact 23m20s
    vi.setSystemTime(new Date('2026-01-15T10:01:40.000Z'));
    comp.syncWallClockTick();
    expect(comp.timeLeft()).toBe(23 * 60 + 20);
    comp.ngOnDestroy();
  });

  it('4: restores existing active session on load without creating a second one', async () => {
    focusSessionsSig.set([
      {
        id: 'existing-active',
        userId: 'user-a',
        durationMinutes: 25,
        mode: '25',
        startTime: '2026-01-15T09:50:00.000Z', // 10 min elapsed -> 15 min left
        endTime: null,
        completed: false
      }
    ]);

    const fixture = TestBed.createComponent(TimerComponent);
    const comp = fixture.componentInstance;
    fixture.detectChanges();

    expect(comp.isActive()).toBe(true);
    expect(comp.timeLeft()).toBe(15 * 60);
    await comp.startTimer();
    expect(addFocusSessionSpy).not.toHaveBeenCalled();
    comp.ngOnDestroy();
  });

  it('5-7: stop click shows confirmation, cancelling keeps running, confirming makes 1 API call', async () => {
    const fixture = TestBed.createComponent(TimerComponent);
    const comp = fixture.componentInstance;
    fixture.detectChanges();

    await comp.startTimer();
    comp.requestStop();
    expect(comp.confirmingStop()).toBe(true);
    expect(comp.isActive()).toBe(true);
    expect(updateFocusSessionSpy).not.toHaveBeenCalled();

    comp.cancelStop();
    expect(comp.confirmingStop()).toBe(false);
    expect(comp.isActive()).toBe(true);

    comp.requestStop();
    await comp.confirmStopTimer();
    expect(updateFocusSessionSpy).toHaveBeenCalledTimes(1);
    expect(comp.isActive()).toBe(false);
    comp.ngOnDestroy();
  });

  it('8: slow API response cannot trigger duplicate settlement', async () => {
    let resolveStop!: (v: unknown) => void;
    updateFocusSessionSpy.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveStop = resolve;
        })
    );

    const fixture = TestBed.createComponent(TimerComponent);
    const comp = fixture.componentInstance;
    fixture.detectChanges();

    await comp.startTimer();
    const p1 = comp.confirmStopTimer();
    const p2 = comp.confirmStopTimer();
    expect(comp.isSettling()).toBe(true);
    expect(updateFocusSessionSpy).toHaveBeenCalledTimes(1);

    resolveStop({ session: { id: 'sess-1', completed: false } });
    await Promise.all([p1, p2]);
    expect(comp.isSettling()).toBe(false);
    comp.ngOnDestroy();
  });

  it('9-10: API error displays visible message and missing Notification does not break completion', async () => {
    vi.stubGlobal('Notification', undefined);
    updateFocusSessionSpy.mockRejectedValueOnce(new Error('Network down'));

    const fixture = TestBed.createComponent(TimerComponent);
    const comp = fixture.componentInstance;
    fixture.detectChanges();

    await comp.startTimer();
    await comp.confirmStopTimer();
    expect(comp.timerError()).toContain('Could not save session completion');

    // Now test completion without Notification API
    updateFocusSessionSpy.mockResolvedValueOnce({ session: { id: 'sess-1', completed: true } });
    await comp.startTimer();
    vi.setSystemTime(new Date('2026-01-15T10:26:00.000Z'));
    comp.syncWallClockTick();
    await Promise.resolve();
    expect(comp.isActive()).toBe(false);
    comp.ngOnDestroy();
  });
});
