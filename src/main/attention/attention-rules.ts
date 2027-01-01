// What the rules make of an alert at this moment, from what is at hand: the rhythm that was learned, the
// hours the owner gave each bot, and their choices.
import {
  attentionApplies,
  routeAttention,
  type AttentionDecision,
  type AttentionEvent
} from '../../shared/attention/attention-router'
import { learnedGoalHours, type GoalHours } from '../../shared/attention/quiet-hours'
import type { RhythmProfile } from '../../shared/attention/rhythm-profile'
import { LONGEST_HOLD_MS, type AttentionAlert, type HeldAlert } from './attention-alert'
import type { AttentionLearningDeps } from './attention-learning'
import { BotQuietHours } from './bot-quiet-hours'

export class AttentionRules {
  profile: RhythmProfile | null = null
  botQuiet = new BotQuietHours()

  /** When goals keep quiet, with the learned night once holding is on. */
  readonly goalHours: GoalHours = learnedGoalHours(() => ({
    profile: this.profile,
    timeZone: this.deps.timeZone(),
    settings: this.deps.settings(),
    desktopAway: this.deps.desktopAway()
  }))

  constructor(private readonly deps: Omit<AttentionLearningDeps, 'files'>) {}

  eventOf(alert: AttentionAlert): AttentionEvent {
    const { botId } = alert.target
    return {
      ...alert,
      quietUntil: this.botQuiet.until(botId, this.deps.now(), this.deps.timeZone())
    }
  }

  decide(alert: AttentionAlert): AttentionDecision {
    return routeAttention(this.eventOf(alert), {
      now: this.deps.now(),
      timeZone: this.deps.timeZone(),
      profile: this.profile,
      settings: this.deps.settings(),
      desktopAway: this.deps.desktopAway()
    })
  }

  /** Until when this one waits; null once it is told, and how. */
  waitsUntil(alert: HeldAlert): { until: number } | { until: null; alone: boolean } {
    const decision = this.decide(alert)
    if (this.deps.now() - alert.heldAt >= LONGEST_HOLD_MS) {
      return { until: null, alone: false }
    }
    return attentionApplies(decision, this.deps.settings())
      ? { until: decision.until }
      : { until: null, alone: decision.reason === 'deadline' }
  }
}
