import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HlmBadge } from '@spartan-ng/helm/badge';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { Change, ChangesService } from './changes.service';

/** One line of a unified diff, with its tone for colouring. */
export function diffLines(text: string): { text: string; tone: 'add' | 'del' | 'file' | 'hunk' | 'plain' }[] {
  return text.split('\n').map((l) => ({
    text: l,
    tone: l.startsWith('diff --git') || l.startsWith('+++') || l.startsWith('---') ? 'file' : l.startsWith('@@') ? 'hunk' : l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : 'plain',
  }));
}

/**
 * Settings → Changes waiting: what Claude finished, to look over and merge here (a fast-forward of master
 * on this machine; nothing is pushed). Discard deletes the branch. Both ask first.
 */
@Component({
  selector: 'app-changes-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, HlmBadge, HlmButton, HlmCardImports],
  host: { class: 'contents' },
  templateUrl: './changes-panel.html',
})
export class ChangesPanel {
  protected readonly changes = inject(ChangesService);
  protected readonly open = signal('');
  protected readonly diff = signal<{ branch: string; lines: ReturnType<typeof diffLines> } | undefined>(undefined);
  protected readonly confirm = signal<{ branch: string; what: 'merge' | 'discard' } | undefined>(undefined);

  protected toggle(c: Change): void {
    this.open.set(this.open() === c.branch ? '' : c.branch);
  }

  protected async showDiff(c: Change): Promise<void> {
    if (this.diff()?.branch === c.branch) return this.diff.set(undefined);
    this.diff.set({ branch: c.branch, lines: diffLines(await this.changes.diff(c)) });
  }

  protected async run(c: Change, what: 'merge' | 'discard'): Promise<void> {
    this.confirm.set(undefined);
    const ok = what === 'merge' ? await this.changes.merge(c) : await this.changes.discard(c);
    if (ok && what === 'merge') setTimeout(() => location.reload(), 4000);
  }

  protected shots(c: Change): number[] {
    return Array.from({ length: c.shots }, (_, i) => i);
  }
}
