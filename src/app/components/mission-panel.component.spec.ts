import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { vi } from 'vitest';
import { MissionPanelComponent } from './mission-panel.component';
import { DbService, type DailyMission } from '../services/db.service';
import { AuthService } from '../services/auth.service';
import { formatLocalDateKey } from './analytics-panel.component';

describe('MissionPanelComponent today-only filtering', () => {
  let missionsSig: ReturnType<typeof signal<DailyMission[]>>;
  let addMissionSpy: ReturnType<typeof vi.fn>;
  let updateMissionSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    missionsSig = signal<DailyMission[]>([]);
    addMissionSpy = vi.fn().mockResolvedValue({ id: 'm-new' });
    updateMissionSpy = vi.fn().mockResolvedValue({});

    TestBed.configureTestingModule({
      imports: [MissionPanelComponent],
      providers: [
        { provide: AuthService, useValue: { user: signal({ uid: 'user-a' }) } },
        {
          provide: DbService,
          useValue: {
            dailyMissions: missionsSig,
            addDailyMission: addMissionSpy,
            updateDailyMission: updateMissionSpy
          }
        }
      ]
    });
  });

  it('1-5: ignores yesterday missions for today limit/rate, preserves history, and caps today at 3', async () => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const yKey = formatLocalDateKey(yesterday);
    const todayKey = formatLocalDateKey(new Date());

    missionsSig.set([
      { id: 'y1', userId: 'user-a', missionText: 'Old 1', completed: true, date: yKey },
      { id: 'y2', userId: 'user-a', missionText: 'Old 2', completed: true, date: yKey },
      { id: 'y3', userId: 'user-a', missionText: 'Old 3', completed: false, date: yKey }
    ]);

    const fixture = TestBed.createComponent(MissionPanelComponent);
    const comp = fixture.componentInstance;
    fixture.detectChanges();

    expect(comp.todayMissions().length).toBe(0);
    expect(comp.completionRate()).toBe(0);
    expect(missionsSig().length).toBe(3); // History preserved

    comp.newMissionText.set('Today task 1');
    await comp.addMission();
    expect(addMissionSpy).toHaveBeenCalledWith(
      expect.objectContaining({ missionText: 'Today task 1', date: todayKey })
    );

    // Cap at 3 for today
    missionsSig.set([
      ...missionsSig(),
      { id: 't1', userId: 'user-a', missionText: 'T1', completed: true, date: todayKey },
      { id: 't2', userId: 'user-a', missionText: 'T2', completed: false, date: todayKey },
      { id: 't3', userId: 'user-a', missionText: 'T3', completed: false, date: todayKey }
    ]);
    expect(comp.todayMissions().length).toBe(3);
    expect(comp.completionRate()).toBe(33);

    comp.newMissionText.set('Blocked 4th task');
    await comp.addMission();
    expect(addMissionSpy).toHaveBeenCalledTimes(1);
  });

  it('6: displays inline error on mission API failure', async () => {
    addMissionSpy.mockRejectedValueOnce(new Error('API down'));
    const fixture = TestBed.createComponent(MissionPanelComponent);
    const comp = fixture.componentInstance;

    comp.newMissionText.set('Fail mission');
    await comp.addMission();
    expect(comp.missionError()).toContain('Could not save mission');
  });

  it('4-6b: exposes role=checkbox, aria-checked, responds to click/keyboard, and shows toggle errors inline', async () => {
    const todayKey = formatLocalDateKey(new Date());
    missionsSig.set([
      { id: 't1', userId: 'user-a', missionText: 'Accessible mission', completed: false, date: todayKey }
    ]);

    const fixture = TestBed.createComponent(MissionPanelComponent);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const checkbox = el.querySelector('button[role="checkbox"]') as HTMLButtonElement;
    expect(checkbox).toBeTruthy();
    expect(checkbox.getAttribute('aria-checked')).toBe('false');

    checkbox.click();
    await Promise.resolve();
    expect(updateMissionSpy).toHaveBeenCalledWith('t1', true);

    updateMissionSpy.mockRejectedValueOnce(new Error('Toggle failed'));
    checkbox.click();
    await Promise.resolve();
    fixture.detectChanges();
    expect(fixture.componentInstance.missionError()).toContain('Could not update mission status');
  });
});
