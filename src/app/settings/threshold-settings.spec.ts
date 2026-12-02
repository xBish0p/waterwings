import { TestBed } from '@angular/core/testing';
import { ThresholdGroups } from './threshold-settings';
import { provideFakes } from './settings-fakes.spec';
import { THRESHOLD_GROUPS } from './threshold-groups';

describe('ThresholdGroups', () => {
  it('shows one box per group, the first open, and a changed number re-scores the positions', async () => {
    const f = provideFakes();
    const fixture = TestBed.createComponent(ThresholdGroups);
    fixture.detectChanges();
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    const boxes = [...el.querySelectorAll('details')];
    expect(boxes.map((d) => d.querySelector('summary')?.textContent?.trim())).toEqual(THRESHOLD_GROUPS.map((g) => g.title));
    expect(boxes.map((d) => d.open)).toEqual([true, false, false, false, false]);
    const input = el.querySelector<HTMLInputElement>('#thr-refreshSeconds')!;
    expect(input.value).toBe(String(f.settings.thresholds().refreshSeconds));
    input.value = '45';
    input.dispatchEvent(new Event('input'));
    expect(f.settings.thresholds().refreshSeconds).toBe(45);
    expect(f.refresh.reassess).toHaveBeenCalled();
  });
});
