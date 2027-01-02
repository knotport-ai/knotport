// Pure bot memory ledger: typed events, fold, authority guard, write-time date anchoring.
import { redactSecretLike } from '../crash-reporting/crash-report-redaction'
export * from './render'

export const BOT_MEMORY_INDEX_LINE_CAP = 200
export const BOT_MEMORY_MAX_BYTES = 25_600
export const BOT_MEMORY_SOURCE_SEPARATOR = ' · from: '
export const BOT_MEMORY_SEED_INTRO =
  'Generated from memory/ledger.jsonl. Use knotport bot memory add|supersede|edit|forget|search.'
export const BOT_MEMORY_NO_FACT = 'bot_memory_no_fact'
export const MEMORY_KINDS = [
  'rule',
  'preference',
  'decision',
  'lesson',
  'fact',
  'reference'
] as const
export type MemoryKind = (typeof MEMORY_KINDS)[number]
export const MEMORY_AUTHORITIES = ['owner', 'owner-delegated', 'bot', 'external'] as const
export type MemoryAuthority = (typeof MEMORY_AUTHORITIES)[number]
export type MemoryStatus = 'active' | 'superseded' | 'forgotten' | 'archived'
type Opt = string | null
type OptD = Partial<Record<'validAt' | 'validUntil', Opt>>
export type EntryFields = OptD & {
  id: string
  kind: MemoryKind
  scope: Opt
  text: string
  noteRef?: Opt
}
export type MemoryEntry = Required<EntryFields> &
  Record<'source' | 'supersedes' | 'supersededBy', Opt> &
  Record<'createdAt' | 'updatedAt', string> &
  Record<'hits' | 'seq', number> & { authority: MemoryAuthority; status: MemoryStatus }
export type ConsolidateOp =
  | { op: 'merge'; dropId: string; keepId: string }
  | { op: 'archive'; targetId: string; reason: string }
  | { op: 'promote-to-note'; targetId: string; noteRef: string; pointerText: string }
  | { op: 'anchor-date'; targetId: string; validAt: string; validUntil?: Opt }
  | ({ op: 'supersede'; kind?: MemoryKind; scope?: Opt; reason?: string } & Record<
      'oldId' | 'newId' | 'newText',
      string
    >)
  | {
      op: 'learn'
      entry: EntryFields
      observedAt: string
      evidence: 'chat' | 'item'
      replaces: string[]
    }
type EvBase = {
  v: 1
  seq: number
  at: string
  authority: MemoryAuthority
  source: Opt
  prev?: string
}
/** All up to `through` is read. When one moment held more than a Dream could read, `within` says how
 *  far into it the reading got, by time and then by id. */
export type DreamCheckpoint = { through: number; within?: { at: number; after: string } }
export type LedgerEvent =
  | (EvBase & { op: 'add' } & EntryFields)
  | (EvBase & { op: 'supersede'; oldId: string; new: EntryFields; reason?: string })
  | (EvBase & OptD & { op: 'edit'; id: string; text: string; kind?: MemoryKind; scope?: Opt })
  | (EvBase & { op: 'forget'; id: string; reason?: string; purged?: boolean })
  | (EvBase & {
      op: 'consolidate'
      runId: string
      trigger: 'night' | 'day' | 'manual'
      model?: string
      dream?: DreamCheckpoint & { chats: number; items: number }
      ops: ConsolidateOp[]
    })
  | (EvBase & { op: 'revert'; targetSeq: number })
export type FoldedLedger = {
  entries: Map<string, MemoryEntry>
  active: MemoryEntry[]
  lastSeq: number
  revertedSeqs: Set<number>
  dreamThrough?: number
  dreamWithin?: DreamCheckpoint['within']
}
export type BotMemoryFact = { id: Opt; line: number; date: Opt; text: string; source: Opt }
export type BotMemoryLine = { line: string; after: Opt }
export const AUTHORITY_RANK: Record<MemoryAuthority, number> = {
  owner: 4,
  'owner-delegated': 3,
  bot: 2,
  external: 1
}
export const isOwnerAuthority = (a: MemoryAuthority) => a === 'owner' || a === 'owner-delegated'
export const isProtectedMemoryKind = (k: MemoryKind) =>
  k === 'rule' || k === 'preference' || k === 'decision'
export const containsMemorySecret = (s: string) => redactSecretLike(s) !== s
export const normalizeMemoryText = (s: string) => s.replace(/\s+/g, ' ').trim()
export const canMutateMemory = (e: Pick<MemoryEntry, 'authority' | 'kind'>, c: MemoryAuthority) =>
  isOwnerAuthority(e.authority) && isProtectedMemoryKind(e.kind) ? isOwnerAuthority(c) : true
const p2 = (n: number) => String(n).padStart(2, '0')
export const botMemoryDate = (d: Date) =>
  `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
function addIsoDays(iso: string, off: number): string {
  const [y = 2026, m = 1, d = 1] = iso.slice(0, 10).split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + off))
  return `${dt.getUTCFullYear()}-${p2(dt.getUTCMonth() + 1)}-${p2(dt.getUTCDate())}`
}
const ZH_D = '\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341'
const ZH_RE =
  /([\u4e00\u4e8c\u4e24\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341]|\d{1,2})\u5929\u540e/
const REL: readonly [RegExp, number][] = [
  [/\bday after tomorrow\b|\u540e\u5929/i, 2],
  [/\btomorrow\b|\u660e\u5929/i, 1],
  [/\byesterday\b|\u6628\u5929/i, -1],
  [/\u524d\u5929/, -2],
  [/\bnext week\b|\u4e0b\u5468/i, 7],
  [/\btoday\b|\u4eca\u5929/i, 0]
]
export function anchorRelativeDate(text: string, refIso: string) {
  const none: Record<'validAt' | 'validUntil', Opt> = { validAt: null, validUntil: null }
  if (!/^\d{4}-\d{2}-\d{2}/.test(refIso)) {
    return none
  }
  const en = /\bin (\d{1,2}) days?\b/i.exec(text)
  const zh = en ? null : ZH_RE.exec(text)
  const t = zh?.[1]
  const zhOff = t === '\u4e24' ? 2 : t && ZH_D.includes(t) ? ZH_D.indexOf(t) + 1 : Number(t)
  const off = en ? Number(en[1]) : t ? zhOff : REL.find(([re]) => re.test(text))?.[1]
  return off !== undefined && (!zh || off > 0)
    ? { validAt: addIsoDays(refIso, off), validUntil: none.validUntil }
    : none
}
export function absolutizeMemoryDates(text: string, refIso: string): string {
  const phrases = [
    REL[0]![0].source,
    ...REL.slice(1).map(([re]) => re.source),
    '\\bin (\\d{1,2}) days?\\b',
    ZH_RE.source
  ]
  return text.replace(
    new RegExp(phrases.join('|'), 'gi'),
    (phrase) => anchorRelativeDate(phrase, refIso).validAt ?? phrase
  )
}
const mkEntry = (b: EntryFields, ev: EvBase, supersedes: Opt = null): MemoryEntry => ({
  ...b,
  scope: b.scope ?? null,
  text: normalizeMemoryText(b.text),
  validAt: b.validAt ?? null,
  validUntil: b.validUntil ?? null,
  noteRef: b.noteRef ?? null,
  authority: ev.authority,
  source: ev.source ?? null,
  createdAt: ev.at,
  updatedAt: ev.at,
  status: 'active',
  supersedes,
  supersededBy: null,
  hits: 0,
  seq: ev.seq
})
export function foldLedger(events: readonly LedgerEvent[]): FoldedLedger {
  const [revertedSeqs, entries] = [new Set<number>(), new Map<string, MemoryEntry>()]
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const ev = events[i]!
    if (ev.op === 'revert' && !revertedSeqs.has(ev.seq)) {
      revertedSeqs.add(ev.targetSeq)
    }
  }
  let lastSeq = 0
  let dream: DreamCheckpoint | undefined
  const set = (id: string, at: string, p: Partial<MemoryEntry>, act = false) => {
    const e = entries.get(id)
    if (e && (!act || e.status === 'active')) {
      Object.assign(e, p, { updatedAt: at })
    }
  }
  const sup = (oldId: string, n: EntryFields, ev: EvBase) => {
    set(oldId, ev.at, { status: 'superseded', supersededBy: n.id })
    entries.set(n.id, mkEntry(n, ev, oldId))
  }
  const applyCon = (o: ConsolidateOp, ev: EvBase) => {
    if (o.op === 'merge') {
      const [d, k] = [entries.get(o.dropId), entries.get(o.keepId)]
      if (d?.status === 'active' && k) {
        const auth =
          AUTHORITY_RANK[d.authority] > AUTHORITY_RANK[k.authority] ? d.authority : k.authority
        set(d.id, ev.at, { status: 'archived', supersededBy: k.id })
        set(k.id, ev.at, { authority: auth, hits: k.hits + d.hits + 1 })
      }
    } else if (o.op === 'archive') {
      set(o.targetId, ev.at, { status: 'archived' }, true)
    } else if (o.op === 'anchor-date') {
      const t = entries.get(o.targetId)
      if (t && !t.validAt) {
        const u = o.validUntil !== undefined ? { validUntil: o.validUntil } : {}
        set(t.id, ev.at, { validAt: o.validAt, ...u })
      }
    } else if (o.op === 'promote-to-note') {
      const p = {
        kind: 'reference' as const,
        noteRef: o.noteRef,
        text: normalizeMemoryText(o.pointerText)
      }
      set(o.targetId, ev.at, p, true)
    } else if (o.op === 'learn') {
      const old = o.replaces.filter((id) => entries.get(id)?.status === 'active')
      for (const id of old) {
        set(id, ev.at, { status: 'superseded', supersededBy: o.entry.id })
      }
      entries.set(
        o.entry.id,
        mkEntry(o.entry, { ...ev, authority: 'owner-delegated', at: o.observedAt }, old[0] ?? null)
      )
    } else {
      const old = entries.get(o.oldId)
      if (old?.status === 'active') {
        const [kind, scope] = [o.kind ?? old.kind, o.scope ?? old.scope]
        sup(o.oldId, { id: o.newId, kind, scope, text: o.newText }, ev)
      }
    }
  }
  for (const ev of events) {
    lastSeq = Math.max(lastSeq, ev.seq)
    if (ev.op === 'consolidate' && ev.dream && ev.dream.through >= (dream?.through ?? 0)) {
      dream = ev.dream
    }
    if (revertedSeqs.has(ev.seq) || ev.op === 'revert') {
      continue
    }
    if (ev.op === 'add') {
      entries.set(ev.id, mkEntry(ev, ev))
    } else if (ev.op === 'supersede') {
      sup(ev.oldId, ev.new, ev)
    } else if (ev.op === 'forget') {
      set(ev.id, ev.at, { status: 'forgotten' })
    } else if (ev.op === 'edit') {
      const { kind, scope, validAt, validUntil } = ev
      set(ev.id, ev.at, {
        text: normalizeMemoryText(ev.text),
        ...(kind && { kind }),
        ...(scope !== undefined && { scope }),
        ...(validAt !== undefined && { validAt }),
        ...(validUntil !== undefined && { validUntil })
      })
    } else {
      ev.ops.forEach((o) => applyCon(o, ev))
    }
  }
  const active = [...entries.values()].filter((e) => e.status === 'active')
  return {
    entries,
    active,
    lastSeq,
    revertedSeqs,
    ...(dream && { dreamThrough: dream.through }),
    ...(dream?.within && { dreamWithin: dream.within })
  }
}
