// Events Knotport Cloud pushes for a bot's Slack, GitHub and Linear. It never polls: the bot's goals
// add rules to the ones the host already listens on, and each delivery becomes a fact.
import type { ConnectorDelivery } from '../../../../shared/connectors/connector-cloud-contract'
import { isRecordValue } from './probe-json'
import { happensOnce, onceKey, type GoalProbeAdapter, type GoalProbeFact } from './probe-adapter'

type TriggerDelivery = Extract<ConnectorDelivery, { kind: 'trigger' }>

export const connectorEventProbe: GoalProbeAdapter = {
  minIntervalMs: null,
  // Only what is pushed after this moment counts.
  head: async (_target, { now }) => String(now),
  poll: async (_target, watermark) => ({ facts: [], watermark })
}

const EVENT_WORDS: Readonly<Record<string, string>> = {
  ci_failed: 'CI failed',
  ci_passed: 'CI passed',
  ci_finished: 'CI finished',
  pr_opened: 'Pull request opened',
  pr_pushed: 'New commits pushed',
  pr_merged: 'Pull request merged',
  pr_closed: 'Pull request closed',
  pr_ready: 'Pull request ready for review',
  pr_conflicted: 'Merge conflict',
  review_requested: 'Review requested',
  review_comment: 'Review comment',
  issue_opened: 'Issue opened',
  issue_closed: 'Issue closed',
  issue_created: 'Issue created',
  issue_moved: 'Issue moved',
  deploy_finished: 'Deploy finished',
  security_alert: 'Security alert',
  workflow_finished: 'Workflow finished'
}

export const eventWords = (event: string): string =>
  EVENT_WORDS[event] ?? `${event[0]?.toUpperCase() ?? ''}${event.slice(1).replaceAll('_', ' ')}`

/** Events a person addresses to the bot or its owner by making them. */
const ADDRESSED: ReadonlySet<string> = new Set(['mentioned', 'review_requested', 'assigned'])

/** The fact one delivery states. The rule's own source and event are used, never the delivery's. */
export function connectorEventFact(
  rule: { source: 'github' | 'slack' | 'linear'; event: string },
  event: TriggerDelivery['event']
): GoalProbeFact | null {
  if (isRecordValue(event.webhook)) {
    return null
  }
  const { subject, place, actor, text } = event
  const at = [place, subject && !subject.includes(place ?? '\n') ? subject : undefined]
  const where = (subject?.startsWith(`${place ?? '\n'}#`) ? [subject] : at).filter(Boolean)
  const said = text?.trim().replace(/\s+/g, ' ')
  return {
    source: rule.source,
    key: subject && happensOnce(rule.event) ? onceKey(rule.event, subject) : event.key,
    event: rule.event,
    summary: [
      eventWords(rule.event),
      where.length > 0 ? ` in ${where.join(' ')}` : '',
      actor ? ` by ${actor}` : '',
      said ? `: ${said}` : ''
    ].join(''),
    ...(event.url ? { url: event.url } : {}),
    occurredAt: event.occurredAt,
    ...(subject ? { anchor: `${rule.source}:${subject.toLowerCase()}` } : {}),
    fields: {
      place,
      subject,
      from_owner: event.fromOwner === true,
      addressed_to_owner: ADDRESSED.has(rule.event) || event.onOwnerMessage === true
    }
  }
}
