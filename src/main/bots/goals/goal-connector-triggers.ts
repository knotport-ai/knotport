// The event rules goals add to the ones this host listens on. They come last, after the owner's own
// automations, and only take the places those leave.
import { createHash } from 'node:crypto'
import {
  CONNECTOR_CLIENT_LIMITS,
  type ConnectorDelivery,
  type ConnectorTrigger
} from '../../../shared/connectors/connector-cloud-contract'
import { GoalProbeTargetSchemas } from '../../../shared/bots/bot-goal-probes'
import type { GoalFindingInput } from './goal-findings'
import { matchesUrgentPredicate } from './goal-urgent-gate'
import type { StoredGoalProbe } from './goal-store-rows'
import { connectorEventFact } from './probes/connector-event-probe'
import { goalFactWeight, type GoalProbeFact } from './probes/probe-adapter'

export type OwnedGoalProbe = StoredGoalProbe & { botId: string }
type TriggerDelivery = Extract<ConnectorDelivery, { kind: 'trigger' }>
type GoalRule = { source: 'github' | 'slack' | 'linear'; event: string; in?: string[] }

const PREFIX = 'bot-goal:'
const GRACE_MINUTES = 60

export const goalAutomationId = (botId: string): string => `${PREFIX}${botId}`
export const isGoalAutomationId = (id: string): boolean => id.startsWith(PREFIX)

function rulesOf(probe: StoredGoalProbe): GoalRule[] {
  const target = GoalProbeTargetSchemas.connector_event.safeParse(probe.target)
  if (probe.adapter !== 'connector_event' || !target.success) {
    return []
  }
  const { source, events } = target.data
  const places = target.data.in?.toSorted()
  return events.map((event) => ({ source, event, ...(places?.length ? { in: places } : {}) }))
}

/** Goals listening for the same thing in the same places share one rule. */
function ruleId(rule: GoalRule): string {
  const about = createHash('sha256')
    .update(JSON.stringify([rule.source, rule.event, rule.in ?? null]))
    .digest('hex')
    .slice(0, 24)
  return `bg:${rule.event}:${about}`
}

export function buildGoalTriggers(
  probes: readonly OwnedGoalProbe[],
  bots: readonly { id: string; paused?: boolean }[],
  taken: number,
  max: number = CONNECTOR_CLIENT_LIMITS.maxHelloTriggers
): ConnectorTrigger[] {
  const listening = new Set(bots.filter((bot) => !bot.paused).map((bot) => bot.id))
  const rules = new Map<string, ConnectorTrigger>()
  for (const probe of probes) {
    if (!listening.has(probe.botId)) {
      continue
    }
    for (const rule of rulesOf(probe)) {
      const id = ruleId(rule)
      rules.set(`${probe.botId}\n${id}`, {
        id,
        automationId: goalAutomationId(probe.botId),
        botId: probe.botId,
        ...rule,
        graceMinutes: GRACE_MINUTES
      })
    }
  }
  return [...rules.values()]
    .toSorted((a, b) => a.botId.localeCompare(b.botId) || a.id.localeCompare(b.id))
    .slice(0, Math.max(0, max - taken))
}

/** What one probed fact becomes for the goal that watches it. */
export function goalFindingOf(probe: StoredGoalProbe, fact: GoalProbeFact): GoalFindingInput {
  const urgent = matchesUrgentPredicate(probe.urgentWhen, fact)
  return {
    source: fact.source,
    key: fact.key,
    summary: fact.summary,
    ...(fact.url ? { url: fact.url } : {}),
    occurredAt: fact.occurredAt,
    ...(fact.anchor ? { anchor: fact.anchor } : {}),
    weight: goalFactWeight(fact) + (urgent ? 1 : 0),
    urgentCandidate: urgent,
    goalIds: [probe.goalId]
  }
}

/** The findings a delivery brings, one per goal that listens for it; null when no goal here does. */
export function goalFindingsOfDelivery(
  probes: readonly OwnedGoalProbe[],
  delivery: Pick<TriggerDelivery, 'automationId' | 'triggerId' | 'botId' | 'event'>
): GoalFindingInput[] | null {
  if (delivery.automationId !== goalAutomationId(delivery.botId)) {
    return null
  }
  const findings = probes
    .filter((probe) => probe.botId === delivery.botId)
    .flatMap((probe) => {
      const rule = rulesOf(probe).find((entry) => ruleId(entry) === delivery.triggerId)
      const fact = rule ? connectorEventFact(rule, delivery.event) : null
      if (!fact) {
        return []
      }
      // Queued since before the goal: no history comes in with it.
      return fact.occurredAt < Number(probe.watermark) ? [] : [goalFindingOf(probe, fact)]
    })
  return findings.length > 0 ? findings : null
}
