import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmBadge, BadgeVariants } from '@spartan-ng/helm/badge';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmTableImports } from '@spartan-ng/helm/table';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { HlmSkeletonImports } from '@spartan-ng/helm/skeleton';
import { Assessment, VolumePace } from '../models';
import { PositionsStore } from '../positions.store';
import { SettingsService } from '../settings.service';
import { JournalService } from '../journal.service';
import { RerangeService } from '../rerange.service';
import { CardHost } from './card-host';
import { momentum, short, usd } from '../advisor';
import { usdShort } from '../poolcheck';
import { gmgnUrl, meteoraUrl, poolLink } from '../links';
import { MIN_EXAMPLES } from '../learn';
import { SCENARIOS, SCENARIO_LABEL, shapeNote } from '../shapes';
import { BACKTEST, firmAllowed } from '../rerange';
import { trendText } from '../monitor';
import { rangeBar } from '../range-bar';
import { smartLine } from '../smart-lp';
import { asOf } from '../st-budget';

const SOL = 'So11111111111111111111111111111111111111112';

/**
 * One open position: verdict, reason, live volume, flags, range, PnL, TP, volume and shape, and when
 * opened, everything behind them. OnPush with a signal input: it redraws only when its own position or
 * the store signals it reads change, not on every update of the page.
 */
@Component({
  selector: 'app-position-card',
  templateUrl: './position-card.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, NgTemplateOutlet, HlmButton, HlmBadge, HlmCardImports, HlmTableImports, HlmSpinnerImports, HlmSkeletonImports],
  // The card's article is the grid item (it spans the row when opened).
  host: { class: 'contents' },
})
export class PositionCard {
  readonly assessment = input.required<Assessment>();

  protected readonly store = inject(PositionsStore);
  protected readonly host = inject(CardHost);
  protected readonly settings = inject(SettingsService);
  protected readonly journal = inject(JournalService);
  protected readonly rerange = inject(RerangeService);

  // Store state and card lines, under the names the template has always used.
  protected readonly tpByRow = this.store.tpByRow;
  protected readonly liveByRow = this.store.liveByRow;
  protected readonly hzByRow = this.store.hzByRow;
  protected readonly expanded = this.store.expanded;
  protected readonly waitingRows = this.store.waitingRows;
  protected readonly clock = this.store.clock;
  protected readonly rowId = (a: Assessment) => this.store.rowId(a);
  protected readonly cardPnl = (a: Assessment) => this.store.cardPnl(a);
  protected readonly walkTp = (a: Assessment) => this.store.walkTp(a);
  protected readonly tpTitle: PositionsStore['tpTitle'] = (a, wt, row) => this.store.tpTitle(a, wt, row);
  protected readonly volVsEntry = (a: Assessment) => this.store.volVsEntry(a);
  protected readonly rangeLabel = (a: Assessment) => this.store.rangeLabel(a);
  protected readonly flagChips = (a: Assessment) => this.store.flagChips(a);
  protected readonly facts = (a: Assessment) => this.store.facts(a);
  protected readonly holderTrend = (a: Assessment) => this.store.holderTrend(a);
  protected readonly poolAgeOf = (a: Assessment) => this.store.poolAgeOf(a);
  protected readonly cardReason = (a: Assessment) => this.store.cardReason(a);
  protected readonly age = (ms: number | undefined) => this.store.age(ms);

  // The page's parts (alarms, alerts, privacy) and the card's actions.
  protected readonly heldSmart = this.host.heldSmart;
  protected readonly alarmFor = (id: string) => this.host.alarmFor(id);
  protected readonly acknowledge = (id: string) => this.host.acknowledge(id);
  protected readonly snoozeAlarm = (id: string) => this.host.snoozeAlarm(id);
  protected readonly toggle = (id: string) => this.host.toggle(id);
  protected readonly toggleWaiting = (id: string) => this.host.toggleWaiting(id);
  protected readonly walletText = (address: string) => this.host.walletText(address);
  protected readonly cardAlertFor = (a: Assessment) => this.host.cardAlertFor(a);
  protected readonly alertLabel: CardHost['alertLabel'] = (kind, source) => this.host.alertLabel(kind, source);
  protected readonly alertTone: CardHost['alertTone'] = (kind) => this.host.alertTone(kind);

  // Formatting and links (pure).
  protected readonly asAssessment = (x: unknown) => x as Assessment;
  protected readonly momentum = momentum;
  protected readonly short = short;
  protected readonly usd = usd;
  protected readonly usdShort = usdShort;
  protected readonly gmgnUrl = gmgnUrl;
  protected readonly poolLink = poolLink;
  protected readonly meteoraUrl = meteoraUrl;
  protected readonly minExamples = MIN_EXAMPLES;
  protected readonly scenarios = SCENARIOS;
  protected readonly scenarioLabel = SCENARIO_LABEL;
  protected readonly shapeNote = shapeNote;
  protected readonly rerangeBacktest = BACKTEST;
  protected readonly firmAllowed = firmAllowed;
  protected readonly trendText = trendText;
  protected readonly rangeBar = rangeBar;
  protected readonly smartLine = smartLine;
  protected readonly stAsOf = asOf;
  protected readonly mcapOf = (a: Assessment) => a.risks.map((r) => r.mcapUsd).find((m) => m !== undefined);
  protected readonly sparkMax = (s: number[]) => Math.max(1e-9, ...s);
  protected readonly secondsAgo = (at: number) => Math.max(0, Math.round((Date.now() - at) / 1000));
  protected readonly nowSec = () => this.clock() / 1000;
  protected readonly sol = (n: number) => `${n >= 0 ? '' : '−'}${Math.abs(n).toFixed(Math.abs(n) < 0.1 ? 4 : 3)} SOL`;
  protected readonly mins = (m: number) => (m < 90 ? `${Math.round(m)}m` : `${(m / 60).toFixed(1)}h`);

  /** The non-SOL token of a pool, for links. */
  protected tokenMint(h: { tokenXMint: string; tokenYMint: string }): string {
    return h.tokenYMint === SOL ? h.tokenXMint : h.tokenXMint === SOL ? h.tokenYMint : h.tokenXMint;
  }
  /** Meteora-style pool label: "100 bin · 2% fee", with the current dynamic fee when it differs. */
  protected poolLabel(binStep: number, base?: number, dynamic?: number): string {
    const fee = base ? ` · ${+base.toFixed(2)}% fee` : '';
    const now = dynamic && base && Math.abs(dynamic - base) > 0.005 ? ` (${+dynamic.toFixed(2)}% now)` : '';
    return `${binStep} bin${fee}${now}`;
  }
  /** Where the time-of-day normal sits on a volume sparkline, % of its height (baseline pace × normal). */
  protected sparkNormal(p: VolumePace): number | undefined {
    if (!p.spark.length || !(p.basePerMin > 0)) return undefined;
    const perBar = (p.basePerMin * p.resolutionSec) / 60;
    const level = ((perBar * (p.normal ?? 1)) / this.sparkMax(p.spark)) * 100;
    return level > 0 && level <= 100 ? level : undefined;
  }
  /** If an icon image can't load, show its text label instead. */
  protected iconFailed(e: Event): void {
    const img = e.target as HTMLImageElement;
    img.hidden = true;
    const label = img.nextElementSibling as HTMLElement | null;
    if (label) label.hidden = false;
  }
  /** The tone of any verdict-like word: red for Close / Don't open, amber for Watch / Wait, green for Hold / Open. */
  protected verdictBadge(v: string | undefined): BadgeVariants['variant'] {
    return v === 'Close' || v === 'Skip' || v === "Don't open" ? 'close' : v === 'Watch' || v === 'Close soon' || v === 'Caution' || v === 'Wait' ? 'watch' : 'hold';
  }
  /** A DOM-safe id for a position's card. */
  protected cardDomId(rowId: string): string {
    return rowId.replace(/[^A-Za-z0-9]/g, '').slice(-24);
  }
}
