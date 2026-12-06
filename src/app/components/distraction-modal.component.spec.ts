import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { DistractionModalComponent } from './distraction-modal.component';

describe('DistractionModalComponent accessibility', () => {
  it('7-9: sets dialog ARIA attributes, moves focus into modal, closes on Escape, and restores focus', () => {
    const trigger = document.createElement('button');
    trigger.textContent = 'Trigger';
    document.body.appendChild(trigger);
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    const fixture = TestBed.createComponent(DistractionModalComponent);
    const comp = fixture.componentInstance;
    const continueSpy = vi.fn();
    comp.continue.subscribe(continueSpy);

    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const dialog = el.querySelector('[role="dialog"]');
    expect(dialog).toBeTruthy();
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    expect(dialog?.getAttribute('aria-labelledby')).toBe('distraction-modal-title');
    expect(document.activeElement).toBe(comp.continueBtn?.nativeElement);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(continueSpy).toHaveBeenCalledTimes(1);

    fixture.destroy();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });
});
