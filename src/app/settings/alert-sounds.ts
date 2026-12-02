import { ChangeDetectionStrategy, Component } from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { SOUNDS, play } from '../sounds';

/** Settings → Alert sounds: one pattern per signal, each with a preview button. */
@Component({
  selector: 'app-alert-sounds',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButton, HlmCardImports],
  host: { class: 'contents' },
  templateUrl: './alert-sounds.html',
})
export class AlertSounds {
  protected readonly sounds = SOUNDS;
  protected readonly playSound = play;
}
