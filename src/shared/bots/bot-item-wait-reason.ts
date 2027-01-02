import { AUTOMATION_RUN_COPY, eventWhat } from '../automations/automation-run-row-words'
import type { AutomationLabelTrigger } from '../automations/automation-wait-label'
import { groupedBy } from '../collections/grouped-by'
import type { CopyTranslate } from '../i18n/english-translate'
import type { BotItem, BotItemLinkView } from './bot-items'
import { parseBotItemWaitsOn, type BotItemWaitsOn } from './bot-item-waits-on'

export type BotItemWaitGroup = 'person' | 'event' | 'dependency' | 'scheduled' | 'other' | 'missing'

export type BotItemWaitWake = Pick<
  Extract<BotItemLinkView, { kind: 'automation' }>,
  'name' | 'on' | 'wakeAt'
>

type WaitReason = { group: BotItemWaitGroup; note: string; wakes: readonly BotItemWaitWake[] }

const PERSON_EVENT =
  /^(?:github\.(?:review|review_comment)|slack\.(?:message|reaction)|gmail\.new_email)$/

/** The group of each kind a bot can say it waits on. */
const GROUP_OF: Readonly<Record<BotItemWaitsOn, BotItemWaitGroup>> = {
  person: 'person',
  event: 'event',
  dependency: 'dependency',
  time: 'scheduled'
}

/** The event that wakes it, else the kind it was set with, else a timed wake, which is often only a
 *  reminder to look again. The note is shown, never read for its meaning. */
function waitGroup(
  note: string,
  wakes: readonly BotItemWaitWake[],
  waitsOn: BotItemWaitsOn | undefined
): BotItemWaitGroup {
  const triggers = wakes.flatMap((wake) => wake.on ?? [])
  if (triggers.length > 0) {
    return triggers.every((trigger) => PERSON_EVENT.test(`${trigger.source}.${trigger.event}`))
      ? 'person'
      : 'event'
  }
  // The desktop reads a host's reply unparsed, so a newer host's kind can reach here.
  const known = parseBotItemWaitsOn(waitsOn)
  if (known) {
    return GROUP_OF[known]
  }
  if (wakes.some((wake) => wake.wakeAt !== undefined)) {
    return 'scheduled'
  }
  return note || wakes.length > 0 ? 'other' : 'missing'
}

export function botItemWaitReason(
  text: string | null | undefined,
  wakes: readonly BotItemWaitWake[] = [],
  waitsOn?: BotItemWaitsOn
): WaitReason {
  const note = text?.trim() ?? ''
  return { group: waitGroup(note, wakes, waitsOn), note, wakes }
}

export function botItemWaitOf(item: Pick<BotItem, 'wait' | 'links'>): WaitReason {
  return botItemWaitReason(
    item.wait?.text,
    item.links.flatMap((link) => (link.kind === 'automation' && link.active ? [link] : [])),
    item.wait?.waitsOn
  )
}

export function groupByBotItemWait<Row>(rows: readonly Row[], reasonOf: (row: Row) => WaitReason) {
  return [...groupedBy(rows, (row) => reasonOf(row).group)].map(([group, rows]) => ({
    group,
    rows
  }))
}

export function botItemWaitGroupName(group: BotItemWaitGroup, t: CopyTranslate): string {
  switch (group) {
    case 'person':
      return t('bots.items.waitGroup.person', 'Person or review')
    case 'event':
      return t('bots.items.waitGroup.event', 'External event')
    case 'dependency':
      return t('bots.items.waitGroup.dependency', 'Dependency')
    case 'scheduled':
      return t('bots.items.waitGroup.scheduled', 'Scheduled time')
    case 'other':
      return t('bots.items.waitGroup.other', 'Other')
    case 'missing':
      return t('bots.items.waitGroup.missing', 'No recorded reason')
  }
}

function triggerText(trigger: AutomationLabelTrigger, t: CopyTranslate): string {
  const event = eventWhat(trigger, (key, values) =>
    t(`components.native-chat.automationRun.${key}`, AUTOMATION_RUN_COPY[key], values)
  )
  return trigger.subject ? `${event} · ${trigger.subject}` : event
}

export function botItemWaitLine(
  reason: WaitReason,
  t: CopyTranslate,
  formatTime: (at: number) => string,
  fullNote = false
): string {
  const wakes = reason.wakes.map((wake) => {
    const events = wake.on?.map((trigger) => triggerText(trigger, t)).join(' / ')
    const condition = events || wake.name || ''
    if (wake.wakeAt === undefined) {
      return condition
    }
    const when = formatTime(wake.wakeAt)
    return condition && events
      ? t('bots.items.waitGroup.eventOrTime', '{{event}} or {{when}}', { event: condition, when })
      : t('bots.items.waitGroup.atTime', 'Wakes at {{when}}', { when })
  })
  const parts = fullNote ? [reason.note, ...wakes] : [...wakes, reason.note]
  return [...new Set(parts.filter(Boolean))].join(' · ') || botItemWaitGroupName('missing', t)
}
