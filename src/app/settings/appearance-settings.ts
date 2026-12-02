import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmLabel } from '@spartan-ng/helm/label';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { UiPrefsStore } from '../ui-prefs.store';

/** Settings → Appearance: theme and base colour (applied to the page by UiPrefsStore). */
@Component({
  selector: 'app-appearance-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HlmButton, HlmCardImports, HlmLabel, HlmNativeSelectImports],
  host: { class: 'contents' },
  templateUrl: './appearance-settings.html',
})
export class AppearanceSettings {
  private readonly uiPrefs = inject(UiPrefsStore);
  protected readonly themes = this.uiPrefs.themes;
  protected readonly theme = this.uiPrefs.theme;
  protected readonly baseColors = this.uiPrefs.baseColors;
  protected readonly baseColor = this.uiPrefs.baseColor;
  protected readonly setTheme = this.uiPrefs.setTheme.bind(this.uiPrefs);
  protected readonly setBaseColor = this.uiPrefs.setBaseColor.bind(this.uiPrefs);
}
