import recognition from '../i18n/locales/input-recognition-zh.json'
import { AUTOMATION_RUN_COPY, eventWhat } from '../automations/automation-run-row-words'
import type { AutomationLabelTrigger } from '../automations/automation-wait-label'
import { groupedBy } from '../collections/grouped-by'
import type { CopyTranslate } from '../i18n/english-translate'
import type { BotItem, BotItemLinkView } from './bot-items'

export type BotItemWaitGroup = 'person' | 'event' | 'dependency' | 'scheduled' | 'other' | 'missing'

export type BotItemWaitWake = Pick<
  Extract<BotItemLinkView, { kind: 'automation' }>,
  'name' | 'on' | 'wakeAt'
>

type WaitReason = { group: BotItemWaitGroup; note: string; wakes: readonly BotItemWaitWake[] }

const PERSON_EVENT =
  /^(?:github\.(?:review|review_comment)|slack\.(?:message|reaction)|gmail\.new_email)$/
const PERSON_NOTE =
  new RegExp(String.raw`\b(?:awaiting|pending|waiting (?:on|for))\b[^.!?]*\b(?:review|approval|sign[- ]off|feedback|reply|response|owner|confirmation)\b|\b(?:owner|teammate|reviewer)(?:['\u2019]s)?\s+(?:review|approval|feedback|reply|response|confirmation|verification)\b|\b(?:review|approval|feedback|reply|response) (?:from|by)\b|${recognition.botWait.personNote}`, 'i')
const DEPENDENCY_NOTE =
  new RegExp(String.raw`\bitem\s*#\d+|^\s*#\d+\b|\b(?:dependency|upstream)\b|\b(?:awaiting|waiting (?:on|for))\s+#\d+|${recognition.botWait.dependencyNote}`, 'i')
const EVENT_NOTE =
  new RegExp(String.raw`\b(?:CI|deploy(?:ment)?|workflow run|build (?:to |has )?(?:finish|pass|complete)|webhook)\b|${recognition.botWait.eventNote}`, 'i')
const SCHEDULE_NOTE =
  /\b(?:wake|resets?|scheduled) (?:at|for|on)\b|\busage (?:limit )?resets?\b|\b(?:until|at)\s+(?:tomorrow|tonight|\d{1,2}:\d{2})\b|\bwait(?:ing)? (?:until|for) (?:tomorrow|tonight)\b/i

function waitGroup(note: string, wakes: readonly BotItemWaitWake[]): BotItemWaitGroup {
  const triggers = wakes.flatMap((wake) => wake.on ?? [])
  if (triggers.length > 0) {
    return triggers.every((trigger) => PERSON_EVENT.test(`${trigger.source}.${trigger.event}`))
      ? 'person'
      : 'event'
  }
  if (wakes.some((wake) => wake.wakeAt !== undefined)) {
    return 'scheduled'
  }
  if (DEPENDENCY_NOTE.test(note)) {
    return 'dependency'
  }
  if (PERSON_NOTE.test(note)) {
    return 'person'
  }
  if (SCHEDULE_NOTE.test(note)) {
    return 'scheduled'
  }
  if (EVENT_NOTE.test(note)) {
    return 'event'
  }
  return note || wakes.length > 0 ? 'other' : 'missing'
}

export function botItemWaitReason(
  text: string | null | undefined,
  wakes: readonly BotItemWaitWake[] = []
): WaitReason {
  const note = text?.trim() ?? ''
  return { group: waitGroup(note, wakes), note, wakes }
}

export function botItemWaitOf(item: Pick<BotItem, 'wait' | 'links'>): WaitReason {
  return botItemWaitReason(
    item.wait?.text,
    item.links.flatMap((link) => (link.kind === 'automation' && link.active ? [link] : []))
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

function waitNoteDetail(note: string): string {
  const marker =
    /\b(?:wake at|resets? at)\b/i.exec(note) ??
    [...note.matchAll(/\b(?:awaiting|pending|waiting (?:on|for)|blocked (?:on|by))\b/gi)].at(-1)
  return marker ? note.slice(marker.index) : note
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
  const detail = reason.group === 'other' ? reason.note : waitNoteDetail(reason.note)
  const parts = fullNote ? [reason.note, ...wakes] : [...wakes, detail]
  return [...new Set(parts.filter(Boolean))].join(' · ') || botItemWaitGroupName('missing', t)
}
