import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { LpFlowLine } from '../lp-flow/lp-flow-line';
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
import { AlertsStore } from '../alerts.store';
import { IncomingAlertsService } from '../incoming-alerts.service';
import { CardClock, cardSince } from './card-clock';
import { CardActivity } from './card-activity';
import { momentum, short, usd } from '../advisor';
import { usdShort } from '../poolcheck';
import { gmgnUrl, meteoraUrl, poolLink } from '../links';
import { MIN_EXAMPLES } from '../learn';
import { SCENARIOS, SCENARIO_LABEL, shapeNote } from '../shapes';
import { BACKTEST, firmAllowed } from '../rerange';
import { trendText } from '../monitor';
import { chainSide, rangeBar, shownRange } from '../range-bar';
import { smartLine } from '../smart-lp';
import { asOf } from '../st-budget';
import { withoutFirstSeen } from '../alerts';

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
  imports: [CardActivity, LpFlowLine, CardClock, DecimalPipe, NgTemplateOutlet, HlmButton, HlmBadge, HlmCardImports, HlmTableImports, HlmSpinnerImports, HlmSkeletonImports],
  // The card's article is the grid item (it spans the row when opened).
  host: { class: 'contents' },
})
export class PositionCard {
  readonly assessment = input.required<Assessment>();

  protected readonly store = inject(PositionsStore);
  protected readonly host = inject(CardHost);
  protected readonly alertsStore = inject(AlertsStore);
  protected readonly settings = inject(SettingsService);
  protected readonly cardSince = cardSince;
  protected readonly journal = inject(JournalService);
  protected readonly rerange = inject(RerangeService);

  // Store state the template reads directly.
  protected readonly clock = this.store.clock;
  protected readonly age = (ms: number | undefined) => this.store.age(ms);

  // This card's figures, each worked out once and kept until something it reads changes (the
  // position, a store signal, the clock), instead of on every redraw.
  protected readonly id = computed(() => this.store.rowId(this.assessment()));
  protected readonly domId = computed(() => this.cardDomId(this.id()));
  protected readonly tpRow = computed(() => this.store.tpByRow().get(this.id()));
  protected readonly live = computed(() => this.store.liveByRow().get(this.id()));
  protected readonly hz = computed(() => this.store.hzByRow().get(this.id()));
  protected readonly isOpen = computed(() => this.store.expanded().has(this.id()));
  protected readonly waiting = computed(() => this.store.waitingRows().has(this.id()));
  protected readonly activeAlarm = computed(() => this.alertsStore.alarmFor(this.id()));
  protected readonly pnl = computed(() => this.store.cardPnl(this.assessment()));
  protected readonly walk = computed(() => this.store.walkTp(this.assessment()));
  protected readonly tpTitleText = computed(() => this.store.tpTitle(this.assessment(), this.walk(), this.tpRow()));
  protected readonly chipList = computed(() => this.store.flagChips(this.assessment()));
  /** Out of range by the chain read while Meteora's (lagging) status still says in. */
  protected readonly chainOut = computed(() => {
    const h = this.assessment().holding;
    const side = chainSide(this.tpRow()?.range, h.binStep);
    return side && h.positionsOutOfRange.length < h.positions.length ? side : undefined;
  });
  /** Which side the price is out on (chain first, else Meteora's), for the range line's colour. */
  protected readonly outSide = computed((): 'above' | 'below' | undefined => {
    const h = this.assessment().holding;
    if (this.chainOut()) return this.chainOut();
    if (!h.positionsOutOfRange.length) return undefined;
    return chainSide(this.tpRow()?.range, 0) ?? h.rangeSide ?? 'below';
  });
  protected readonly rangeText = computed(() => this.store.rangeLabel(this.assessment(), this.chainOut()));
  protected readonly factsText = computed(() => this.store.facts(this.assessment()));
  protected readonly volEntry = computed(() => this.store.volVsEntry(this.assessment()));
  protected readonly cardAlert = computed(() => this.alertsStore.cardAlertFor(this.assessment()));
  protected readonly reason = computed(() => this.store.cardReason(this.assessment()));
  protected readonly holders = computed(() => this.store.holderTrend(this.assessment()));
  protected readonly poolAge = computed(() => this.store.poolAgeOf(this.assessment()));
  protected readonly mom = computed(() => momentum(this.assessment().pool, this.assessment().pace));
  protected readonly mcap = computed(() => this.assessment().risks.map((r) => r.mcapUsd).find((m) => m !== undefined));

  // The page's parts (alarms, alerts, privacy) and the card's actions.
  protected readonly heldSmart = inject(IncomingAlertsService).heldSmart;
  protected readonly acknowledge = (id: string) => this.alertsStore.acknowledge(id);
  protected readonly snoozeAlarm = (id: string) => this.alertsStore.snoozeAlarm(id);
  protected readonly toggle = (id: string) => this.host.toggle(id);
  protected readonly toggleWaiting = (id: string) => this.host.toggleWaiting(id);
  protected readonly walletText = (address: string) => this.host.walletText(address);
  protected readonly alertLabel: AlertsStore['alertLabel'] = (kind, source) => this.alertsStore.alertLabel(kind, source);
  protected readonly alertTone: AlertsStore['alertTone'] = (kind) => this.alertsStore.alertTone(kind);

  // Formatting and links (pure).
  protected readonly asAssessment = (x: unknown) => x as Assessment;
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
  protected readonly shownRange = shownRange;
  protected readonly smartLine = smartLine;
  protected readonly stAsOf = asOf;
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
  /** Two reason lines that say the same thing, one with "(first seen …)" and one without. */
  protected sameReason(a: string | undefined, b: string | undefined): boolean {
    return !!a && !!b && withoutFirstSeen(a) === withoutFirstSeen(b);
  }
  /** A DOM-safe id for a position's card. */
  protected cardDomId(rowId: string): string {
    return rowId.replace(/[^A-Za-z0-9]/g, '').slice(-24);
  }
}
