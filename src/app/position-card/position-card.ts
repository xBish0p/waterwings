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
import { CardsStore } from '../cards.store';
import { PositionsRefreshService } from '../positions-refresh.service';
import { UiPrefsStore } from '../ui-prefs.store';
import { AlertsStore } from '../alerts.store';
import { IncomingAlertsService } from '../incoming-alerts.service';
import { CardClock, cardSince } from './card-clock';
import { CardActivity } from './card-activity';
import { momentum, short, usd } from '../advisor';
import { usdShort } from '../poolcheck';
import { gmgnUrl, meteoraUrl, poolLink, tokenMint } from '../links';
import { iconFailed, mins, poolLabel, sol } from '../format';
import { cardDomId } from '../cards';
import { MIN_EXAMPLES } from '../learn';
import { SCENARIOS, SCENARIO_LABEL, shapeNote } from '../shapes';
import { BACKTEST, firmAllowed } from '../rerange';
import { trendText } from '../monitor';
import { chainSide, rangeBar, shownRange } from '../range-bar';
import { smartLine } from '../smart-lp';
import { asOf } from '../st-budget';
import { withoutFirstSeen } from '../alerts';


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
  private readonly cards = inject(CardsStore);
  private readonly refresh = inject(PositionsRefreshService);
  private readonly uiPrefs = inject(UiPrefsStore);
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
  protected readonly domId = computed(() => cardDomId(this.id()));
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
  protected readonly toggle = (id: string) => this.cards.toggle(id);
  protected readonly toggleWaiting = (id: string) => this.refresh.toggleWaiting(id);
  protected readonly walletText = (address: string) => this.uiPrefs.walletText(address);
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
  protected readonly sol = sol;
  protected readonly mins = mins;
  protected readonly tokenMint = tokenMint;
  protected readonly poolLabel = poolLabel;
  protected readonly iconFailed = iconFailed;
  /** Where the time-of-day normal sits on a volume sparkline, % of its height (baseline pace × normal). */
  protected sparkNormal(p: VolumePace): number | undefined {
    if (!p.spark.length || !(p.basePerMin > 0)) return undefined;
    const perBar = (p.basePerMin * p.resolutionSec) / 60;
    const level = ((perBar * (p.normal ?? 1)) / this.sparkMax(p.spark)) * 100;
    return level > 0 && level <= 100 ? level : undefined;
  }
  /** The tone of any verdict-like word: red for Close / Don't open, amber for Watch / Wait, green for Hold / Open. */
  protected verdictBadge(v: string | undefined): BadgeVariants['variant'] {
    return v === 'Close' || v === 'Skip' || v === "Don't open" ? 'close' : v === 'Watch' || v === 'Close soon' || v === 'Caution' || v === 'Wait' ? 'watch' : 'hold';
  }
  /** Two reason lines that say the same thing, one with "(first seen …)" and one without. */
  protected sameReason(a: string | undefined, b: string | undefined): boolean {
    return !!a && !!b && withoutFirstSeen(a) === withoutFirstSeen(b);
  }
}
