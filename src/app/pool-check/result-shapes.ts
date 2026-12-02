import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { HlmTableImports } from '@spartan-ng/helm/table';
import { ShapeReport } from '../tp-row';
import { SCENARIOS, SCENARIO_LABEL } from '../shapes';

/** Compare shapes: every shape's net result per scenario and at the SL. The host is the details element itself. */
@Component({
  selector: 'details[app-result-shapes]',
  templateUrl: './result-shapes.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, HlmTableImports],
})
export class ResultShapes {
  readonly report = input.required<ShapeReport>();
  protected readonly scenarios = SCENARIOS;
  protected readonly scenarioLabel = SCENARIO_LABEL;
}
