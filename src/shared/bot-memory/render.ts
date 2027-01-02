// Deterministic pinned-first MEMORY.md renderer and markdown fact parser.
import * as L from './ledger'

const kLbl = (k: L.MemoryKind) =>
  k === 'preference'
    ? 'Prefers'
    : k === 'decision'
      ? 'Decided'
      : k === 'reference'
        ? 'Ref'
        : `${k[0]!.toUpperCase()}${k.slice(1)}`
const utf8 = (s: string) => {
  let n = 0
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i)
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c >= 0xd800 && c <= 0xdfff ? 2 : 3
  }
  return n
}
function trunc(s: string, maxB: number): string {
  if (utf8(s) <= maxB) {
    return s
  }
  let [out, used] = ['', 0]
  for (const ch of s) {
    const b = utf8(ch)
    if (used + b + 3 > maxB) {
      break
    }
    out += ch
    used += b
  }
  return `${out}\u2026`
}
function fmtBullet(e: L.MemoryEntry, compact: boolean, maxB = 0): string {
  const v = e.validAt ? ` (date:${e.validAt})` : ''
  const src = e.source ? `${L.BOT_MEMORY_SOURCE_SEPARATOR}${e.source}` : ''
  if (compact) {
    const t = e.text.replace(/^(?:Rule|Prefers|Decided|Lesson|Fact)(?:\s*\([^)]*\))?:\s*/i, '')
    const raw = `[${e.id}] ${t}${v}${src}`
    return maxB > 0 ? trunc(raw, maxB) : raw
  }
  const hasK = /^(?:Rule|Prefers|Decided|Lesson|Fact)\b/i.test(e.text)
  const lbl = hasK ? e.text : `${kLbl(e.kind)}${e.scope ? ` (${e.scope})` : ''}: ${e.text}`
  return `- [${e.id}] ${e.createdAt.slice(0, 10)} ${lbl}${v}${src}`
}
type RenderOpts = Partial<Record<'maxLines' | 'maxBytes', number>> & {
  todayIso?: string
  notes?: readonly { path: string; title: string }[]
  pinOwnerRules?: boolean
}
const kPri = (k: L.MemoryKind) => (k === 'rule' ? 0 : k === 'preference' ? 1 : 2)
const byRec = (a: L.MemoryEntry, b: L.MemoryEntry) =>
  b.updatedAt.localeCompare(a.updatedAt) || b.hits - a.hits || a.id.localeCompare(b.id)
const byPin = (a: L.MemoryEntry, b: L.MemoryEntry) =>
  L.AUTHORITY_RANK[b.authority] - L.AUTHORITY_RANK[a.authority] ||
  kPri(a.kind) - kPri(b.kind) ||
  byRec(a, b)

export function renderMemoryMarkdown(state: L.FoldedLedger, opts: RenderOpts = {}) {
  const [today, maxL] = [opts.todayIso ?? L.botMemoryDate(new Date()), opts.maxLines ?? 200]
  const maxB = opts.maxBytes ?? (state.active.length > 200 ? 18_800 : L.BOT_MEMORY_MAX_BYTES)
  const fresh = state.active.filter(
    (e) => e.kind !== 'fact' || !e.validUntil || e.validUntil >= today
  )
  const isPin = (e: L.MemoryEntry) =>
    L.isOwnerAuthority(e.authority) && L.isProtectedMemoryKind(e.kind)
  const pinned = opts.pinOwnerRules === false ? [] : fresh.filter(isPin).toSorted(byPin)
  const pinIds = new Set(pinned.map((e) => e.id))
  const working = fresh.filter((e) => !pinIds.has(e.id)).toSorted(byRec)
  const [lines, shownIds]: [string[], string[]] = [[], []]
  const noteCap = opts.notes?.length ? Math.min(opts.notes.length, 6) + 2 : 0
  const [bodyL, bodyB] = [Math.max(10, maxL - 2 - noteCap), Math.max(1024, maxB - 220)]
  let usedB = 0
  const push = (line: string, ids: readonly string[] = [], limL = bodyL, limB = bodyB) => {
    const cost = utf8(line) + 1
    if (lines.length + 1 > limL || usedB + cost > limB) {
      return false
    }
    lines.push(line)
    usedB += cost
    shownIds.push(...ids)
    return true
  }
  const addList = (list: readonly L.MemoryEntry[]) =>
    list.every((e) => push(fmtBullet(e, false), [e.id]))
  if (pinned.length) {
    push('## Pinned Rules & Preferences')
    const fullB = pinned.reduce((s, e) => s + utf8(fmtBullet(e, false)) + 1, 0)
    if (pinned.length <= bodyL - 6 && fullB <= bodyB * 0.72) {
      addList(pinned)
    } else {
      const compB = pinned.reduce((s, e) => s + utf8(fmtBullet(e, true)) + 3, 0)
      const capB =
        compB > bodyB - 400 ? Math.max(16, Math.floor((bodyB - 500) / pinned.length) - 3) : 0
      const step = Math.max(2, Math.ceil(pinned.length / Math.max(1, bodyL - 6)))
      for (let i = 0; i < pinned.length; i += step) {
        const ch = pinned.slice(i, i + step)
        const line = `- ${ch.map((e) => fmtBullet(e, true, capB)).join(' ; ')}`
        if (
          !push(
            line,
            ch.map((e) => e.id)
          )
        ) {
          break
        }
      }
    }
  }
  if (working.length && lines.length + 2 < bodyL) {
    push('')
    push('## Active Memory')
    addList(working)
  }
  if (opts.notes?.length && lines.length + 2 < maxL - 1) {
    lines.push('', '## Notes')
    opts.notes.slice(0, 6).every((n) => push(`- ${n.path} — ${n.title}`, [], maxL - 1, maxB - 160))
  }
  lines.push(
    `<!-- Rendered from memory/ledger.jsonl (seq ${state.lastSeq}). Showing ${shownIds.length}/${fresh.length} active entries. Run 'knotport bot memory search' for full recall. -->`
  )
  const markdown = `${lines.join('\n')}\n`
  const omittedCount = Math.max(0, fresh.length - shownIds.length)
  return { markdown, shownIds, omittedCount, bytes: utf8(markdown), lineCount: lines.length }
}
const NON_FACT = /^(?:#{1,6}(?:\s|$)|\||<!--|[\s*_=:-]+$)/
export const countBotMemoryLines = (t: string) =>
  t.trimEnd() === '' ? 0 : t.trimEnd().split(/\r?\n/).length
export const loadedBotMemoryLines = (t: string, cap = L.BOT_MEMORY_INDEX_LINE_CAP) => {
  const lines = t.trimEnd().split(/\r?\n/)
  return { lines: lines.slice(0, cap), omitted: Math.max(0, lines.length - cap) }
}
export function parseBotMemoryFacts(text: string): L.BotMemoryFact[] {
  const facts: L.BotMemoryFact[] = []
  let inFence = false
  text.split(/\r?\n/).forEach((raw, line) => {
    const plain = raw.trim()
    if (/^(`{3,}|~{3,})/.test(plain)) {
      inFence = !inFence
      return
    }
    const skip = inFence || !plain || plain === L.BOT_MEMORY_SEED_INTRO || NON_FACT.test(plain)
    const rawBody = skip ? '' : (/^\s*[-*]\s+(.*)$/.exec(raw)?.[1] ?? plain).trim()
    if (!rawBody || rawBody.startsWith('memory/notes/')) {
      return
    }
    const idm = /^\[(m_[a-z0-9_]+)\]\s+(.*)$/.exec(rawBody)
    const body = idm ? idm[2]!.trim() : rawBody
    const dm = /^(\d{4}-\d{2}-\d{2})(?:\s*[:\u2013\u2014-]\s*|\s+)(.*)$/.exec(body)
    const rest = dm ? dm[2]!.trim() : body
    const at = rest.lastIndexOf(L.BOT_MEMORY_SOURCE_SEPARATOR)
    const txt = at > 0 ? rest.slice(0, at).trim() : rest
    const src = at > 0 ? rest.slice(at + L.BOT_MEMORY_SOURCE_SEPARATOR.length).trim() || null : null
    facts.push({ id: idm?.[1] ?? null, line, date: dm?.[1] ?? null, text: txt, source: src })
  })
  return facts
}
/** The facts of a rendered file, one for each entry: a long list of rules has several to a line. */
export const renderedMemoryFacts = (text: string): L.BotMemoryFact[] =>
  parseBotMemoryFacts(
    text
      .split(/\r?\n/)
      // Only a line that starts an entry without its day holds more than one.
      .map((line) =>
        /^- \[m_[a-z0-9_]+\] (?!\d{4}-\d{2}-\d{2} )/.test(line)
          ? line.replace(/ ; (?=\[m_[a-z0-9_]+\] )/g, '\n- ')
          : line
      )
      .join('\n')
  )
/** Whether a fact still says what the renderer writes for this entry, in any of its forms. */
export function isMemoryAsRendered(e: L.MemoryEntry, fact: L.BotMemoryFact): boolean {
  const said = L.normalizeMemoryText(fact.text)
  const [full, compact] = [fmtBullet(e, false), `- ${fmtBullet(e, true)}`].map((line) =>
    L.normalizeMemoryText(parseBotMemoryFacts(line)[0]?.text ?? '')
  )
  if (said === e.text || said === full || said === compact) {
    return true
  }
  // Without room for all of it, the short form ends early, at times within its source.
  const whole = `${compact}${e.source ? `${L.BOT_MEMORY_SOURCE_SEPARATOR}${e.source}` : ''}`
  return fact.date === null && said.endsWith('\u2026') && whole.startsWith(said.slice(0, -1))
}
export function findBotMemoryFact(text: string, fact: L.BotMemoryFact) {
  const facts = parseBotMemoryFacts(text)
  const same = (e: L.BotMemoryFact) => e.text === fact.text && e.date === fact.date
  const byId = fact.id ? facts.find((e) => e.id === fact.id) : undefined
  return byId ?? facts.find((e) => same(e) && e.line === fact.line) ?? facts.find(same)
}
export const botMemorySourceLink = (src: string) => {
  const m = /^(.*?)\s*<(https:\/\/[^\s<>]+)>$/.exec(src)
  return m ? { text: m[1]!, url: m[2]! } : { text: src, url: null }
}
export const botMemoryFactHasWords = (t: string) =>
  L.normalizeMemoryText(t).replace(/^[-*]\s+/, '').length > 0
