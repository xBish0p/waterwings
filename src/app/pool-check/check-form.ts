import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DecimalPipe } from '@angular/common';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmBadge } from '@spartan-ng/helm/badge';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmLabel } from '@spartan-ng/helm/label';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { PoolCheckService } from '../pool-check.service';
import { Shape } from '../sided';
import { usd } from '../advisor';
import { poolLabel } from '../format';

/**
 * The Pool check form: address, size, bins and shape, Check pool, what's being checked, the message,
 * and the token's pools to pick from. The fields are the check service's own (signals), so a check
 * opened from the Pools column fills them in here too.
 */
@Component({
  selector: 'app-check-form',
  templateUrl: './check-form.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, DecimalPipe, HlmButton, HlmBadge, HlmCardImports, HlmInput, HlmLabel, HlmSpinnerImports],
  host: { class: 'contents' },
})
export class CheckForm {
  private readonly check = inject(PoolCheckService);
  /** The element briefly highlighted ('check-panel' after a re-check; CheckActions). */
  readonly revealed = input('');

  protected readonly checkInput = this.check.formInput;
  protected readonly checkDepositSol = this.check.formDepositSol;
  protected readonly checkBins = this.check.formBins;
  protected readonly checkShape = this.check.formShape;
  protected readonly shapes: Shape[] = ['Spot', 'Curve', 'Bid-Ask', 'Hybrid'];
  protected readonly checkBusy = this.check.checkBusy;
  protected readonly checkingName = this.check.checkingName;
  protected readonly checkMessage = this.check.checkMessage;
  protected readonly checkChoices = this.check.checkChoices;
  protected readonly rankedChoices = this.check.rankedChoices;
  protected readonly pickedPool = this.check.pickedPool;
  protected readonly poolLabel = poolLabel;
  protected readonly usd = usd;

  protected poolCheck(): void {
    void this.check.poolCheck();
  }
  protected pickPool(p: Parameters<PoolCheckService['pickPool']>[0]): void {
    void this.check.pickPool(p);
  }
}
