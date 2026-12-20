// Shared UI/RPC view types & copy helpers for Settings, Mobile, Home Chat receipts, Consolidation.
import * as z from 'zod'
import type { AgentJournalItemBody } from '../agent-session/journal/agent-session-journal-types'
import type { BotChatTranslate } from '../bots/bot-chat-tree'
import { redactSecretLike } from '../crash-reporting/crash-report-redaction'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { type BotMemoryLine, type LedgerEvent, parseBotMemoryFacts } from './ledger'

export const BOT_MEMORY_ARCHIVE = 'archive.md'
export const BOT_MEMORY_UPDATED_NOTE = 'Memory updated'
export const TIDY_UP_EVERY_CHOICES = ['night', 'week'] as const
export type TidyUpEvery = (typeof TIDY_UP_EVERY_CHOICES)[number]
export const TIDY_UP_HOURS = { from: 3, until: 8 } as const
export const TIDY_UP_NOTE_PRESENTATION = 'tidy-up'
export const BOT_MEMORY_UPDATED_COPY = {
  added: 'Added',
  removed: 'Removed',
  noteChanged: 'Note changed',
  indexChanged: 'MEMORY.md changed',
  openMemory: 'Open memory'
} as const
export const BotTidyUpSchema = lazyZodSchema(() => {
  const every = z.enum(TIDY_UP_EVERY_CHOICES).catch('night').optional()
  return z.object({ on: z.boolean(), every, since: z.number().optional() })
})
export type BotTidyUp = { on: boolean; every: TidyUpEvery; since?: number }
export const botTidyUp = (b: { tidyUp?: z.infer<typeof BotTidyUpSchema> }): BotTidyUp => ({
  on: b.tidyUp?.on ?? true,
  every: b.tidyUp?.every ?? 'night',
  ...(b.tidyUp?.since !== undefined && { since: b.tidyUp.since })
})
export const patchTidyUp = (c: BotTidyUp, p: Partial<BotTidyUp>, now: number): BotTidyUp => {
  const [on, every] = [p.on ?? c.on, p.every ?? c.every]
  const since = on && !c.on ? now : c.since
  return { on, every, ...(since !== undefined && { since }) }
}
export const BotTidyUpSummarySchema = lazyZodSchema(() => {
  const [s, n, sa] = [z.string(), z.number(), z.array(z.string())]
  const filed = z.array(z.object({ topic: s, count: n }))
  const base = { at: n, tookMs: n, chats: n, rowId: s.nullable(), learned: sa, replaced: sa }
  return z.object({
    ...base,
    filed,
    moved: n,
    merged: n,
    skipped: sa.optional(),
    trigger: z.enum(['manual', 'night']).optional()
  })
})
export type BotTidyUpSummary = z.infer<typeof BotTidyUpSummarySchema>
export const tidyUpChangeCount = (s: BotTidyUpSummary) => {
  const filed = s.filed.reduce((a, x) => a + x.count, 0)
  return s.moved + s.merged + s.learned.length + s.replaced.length + filed
}
export type BotTidyUpView = Record<'turnedOff' | 'error', string | null> & {
  setting: Pick<BotTidyUp, 'on' | 'every'>
  last: (BotTidyUpSummary & { undone: boolean }) | null
  running: boolean
  turnedOffFailure?: unknown
  failure?: unknown
}
export type BotTidyUpNote = { botId: string; changes: number }
export const tidyUpNoteText = (n: BotTidyUpNote) => `Dream · ${n.changes} changes`
export const tidyUpNoteOf = (body: AgentJournalItemBody): BotTidyUpNote | null => {
  const v = 'tidyUp' in body && typeof body.tidyUp === 'object' ? body.tidyUp : null
  const ok = v && 'botId' in v && 'changes' in v
  return ok && typeof v.botId === 'string' && typeof v.changes === 'number'
    ? { botId: v.botId, changes: v.changes }
    : null
}
export type BotMemoryAuthor =
  | { kind: 'chat'; sessionId: string; source: string | null }
  | { kind: 'owner' }
  | { kind: 'bot'; sessionId: string }
  | { kind: 'undo'; of: string }
  | { kind: 'tidy-up' }
export type BotMemoryHistoryRow = {
  id: string
  at: number
  by: BotMemoryAuthor
  change: { added: BotMemoryLine[]; removed: BotMemoryLine[] }
  undoable: boolean
}
export type BotMemoryHistoryView = BotMemoryHistoryRow & { chat: string | null }
export type BotMemoryHistoryKind = 'tidy-up' | 'undo' | 'edit' | 'forget' | 'add'
const ln = (id: string, text: string): BotMemoryLine => ({ line: `- [${id}] ${text}`, after: null })
const authorOf = (ev: LedgerEvent): BotMemoryAuthor =>
  ev.op === 'consolidate'
    ? { kind: 'tidy-up' }
    : ev.op === 'revert'
      ? { kind: 'undo', of: String(ev.targetSeq) }
      : ev.authority === 'owner'
        ? { kind: 'owner' }
        : { kind: 'chat', sessionId: ev.source ?? '', source: ev.source }
export function ledgerEventsToHistoryRows(events: readonly LedgerEvent[]): BotMemoryHistoryRow[] {
  const byId = new Map<string, string>()
  const reverted = new Set<number>()
  for (const event of events.toReversed()) {
    if (event.op === 'revert' && !reverted.has(event.seq)) {
      reverted.add(event.targetSeq)
    }
  }
  return events
    .filter((ev) => ev.op !== 'consolidate' || ev.ops.length > 0)
    .map((ev): BotMemoryHistoryRow => {
      const [added, removed]: [BotMemoryLine[], BotMemoryLine[]] = [[], []]
      const drop = (id: string) => removed.push(ln(id, byId.get(id) ?? id))
      const put = (id: string, text: string) => (byId.set(id, text), added.push(ln(id, text)))
      if (ev.op === 'add') {
        put(ev.id, ev.text)
      } else if (ev.op === 'forget') {
        drop(ev.id)
      } else if (ev.op === 'edit' || ev.op === 'supersede') {
        drop(ev.op === 'edit' ? ev.id : ev.oldId)
        put(ev.op === 'edit' ? ev.id : ev.new.id, ev.op === 'edit' ? ev.text : ev.new.text)
      } else if (ev.op === 'consolidate') {
        for (const o of ev.ops) {
          if (o.op === 'merge' || o.op === 'archive') {
            drop(o.op === 'merge' ? o.dropId : o.targetId)
          } else if (o.op === 'supersede') {
            drop(o.oldId)
            put(o.newId, o.newText)
          } else if (o.op === 'promote-to-note') {
            drop(o.targetId)
            put(o.targetId, o.pointerText)
          } else if (o.op === 'learn') {
            o.replaces.forEach(drop)
            put(o.entry.id, o.entry.text)
          }
        }
      }
      const undoable = !reverted.has(ev.seq) && (ev.op !== 'forget' || !ev.purged)
      return {
        id: String(ev.seq),
        at: Date.parse(ev.at) || 0,
        by: authorOf(ev),
        change: { added, removed },
        undoable
      }
    })
    .toReversed()
}
export const botMemoryHistoryLine = ({ line }: BotMemoryLine) =>
  line.replace(/^\s*[-*]\s+/, '').trim()
export const botMemoryHistoryKind = ({ by, change }: BotMemoryHistoryView): BotMemoryHistoryKind =>
  by.kind === 'tidy-up' || by.kind === 'undo'
    ? by.kind
    : change.added.length && change.removed.length
      ? 'edit'
      : change.removed.length
        ? 'forget'
        : 'add'
const H = 'settings.bots.memoryHistory'
export function botMemoryHistorySummary(t: BotChatTranslate, row: BotMemoryHistoryView): string {
  const [a, r] = [row.change.added.length, row.change.removed.length]
  const f = (e: BotMemoryLine) => parseBotMemoryFacts(e.line)[0]?.text ?? e.line.trim()
  if (row.by.kind === 'tidy-up') {
    const o = { count: a + r, defaultValue_one: 'Changed {{count}} line' }
    return t(`${H}.tidied`, 'Changed {{count}} lines', o)
  }
  if (a === 1 && r <= 1) {
    const [k, w] = r ? ['edited', 'Edited'] : ['added', 'Added']
    return t(`${H}.${k}`, `${w}: {{fact}}`, { fact: f(row.change.added[0]!) })
  }
  if (!a && r === 1) {
    return t(`${H}.forgot`, 'Forgot: {{fact}}', { fact: f(row.change.removed[0]!) })
  }
  const [k, w] = !r
    ? ['addedMany', 'Added']
    : a
      ? ['changedMany', 'Changed']
      : ['forgotMany', 'Forgot']
  return t(`${H}.${k}`, `${w} {{count}} lines`, { count: a + r })
}
export function botMemoryHistoryAuthor(t: BotChatTranslate, row: BotMemoryHistoryView): string {
  const tr = (k: string, d: string, o?: Record<string, unknown>) => t(`${H}.${k}`, d, o)
  const ch = row.chat ? tr('chat', 'Chat “{{title}}”', { title: row.chat }) : tr('aChat', 'A chat')
  const b = row.by
  const m: Record<string, string> = {
    owner: tr('owner', 'You, in Settings'),
    bot: tr('bot', 'Forget, from {{chat}}', { chat: ch }),
    undo: tr('undo', 'Undo'),
    'tidy-up': tr('tidyUp', 'Dream · Undo reverts this run’s memory changes')
  }
  const chatSrc =
    b.kind === 'chat' && b.source
      ? tr('chatFrom', '{{chat}} · from {{source}}', { chat: ch, source: b.source })
      : ch
  const author = b.kind === 'chat' ? chatSrc : m[b.kind]!
  return row.undoable
    ? author
    : tr('secret', '{{author}} · Can’t be undone: it held a secret', { author })
}
export const BotMemoryUpdatedNoteSchema = lazyZodSchema(() => {
  const [s, sa, nn] = [z.string(), z.array(z.string()), z.number().int().nonnegative()]
  return z.object({ botId: s, added: sa, removed: sa, topics: sa, otherChanges: nn })
})
export type BotMemoryUpdatedNote = z.infer<typeof BotMemoryUpdatedNoteSchema>
export type BotMemoryUpdatedRow = Record<'key' | 'text', string> & {
  change: 'added' | 'removed' | 'noteChanged'
}
const safe = (v: string) =>
  redactSecretLike(v) !== v || /\[redacted[^\]]*\]/i.test(v) ? 'value hidden' : v
export function botMemoryUpdatedSummary(n: BotMemoryUpdatedNote): string {
  const [a, r, t] = [n.added.length, n.removed.length, n.topics.length]
  const nt = t === 1 ? 'note changed' : 'notes changed'
  const c: [number, string][] = [
    [a, 'added'],
    [r, 'removed'],
    [t, nt]
  ]
  const [parts, total] = [c.filter(([k]) => k > 0), a + r + t + n.otherChanges]
  const s =
    n.otherChanges > 0 || parts.length > 2
      ? `${total} ${total === 1 ? 'change' : 'changes'}`
      : parts.map(([k, w]) => `${k} ${w}`).join(', ')
  return s ? `${BOT_MEMORY_UPDATED_NOTE} · ${s}` : BOT_MEMORY_UPDATED_NOTE
}
export function botMemoryUpdatedNoteOf(body: AgentJournalItemBody): BotMemoryUpdatedNote | null {
  const raw = 'botMemoryUpdated' in body ? body.botMemoryUpdated : null
  const p = BotMemoryUpdatedNoteSchema.safeParse(raw)
  if (!p.success) {
    return null
  }
  const d = p.data
  const [added, removed, topics] = [d.added.map(safe), d.removed.map(safe), d.topics.map(safe)]
  return { botId: d.botId, added, removed, topics, otherChanges: d.otherChanges }
}
export function botMemoryUpdatedRows(n: BotMemoryUpdatedNote): BotMemoryUpdatedRow[] {
  const seen = new Map<string, number>()
  const add = (change: BotMemoryUpdatedRow['change'], lines: string[]) =>
    lines.map((l) => {
      const text = safe(l)
      const k = (seen.get(`${change}:${text}`) ?? 0) + 1
      seen.set(`${change}:${text}`, k)
      return { change, key: `${text}:${k}`, text }
    })
  return [...add('added', n.added), ...add('removed', n.removed), ...add('noteChanged', n.topics)]
}
