import * as fs from 'node:fs'
import { join } from 'node:path'
import {
  parseBotMemoryFacts,
  renderMemoryMarkdown,
  containsMemorySecret,
  type FoldedLedger,
  type MemoryEntry
} from '../../../shared/bot-memory/ledger'

export const DREAM_TOPIC_NAME = '_dream-lessons.md'
const NOTE = `memory/${DREAM_TOPIC_NAME}`
const NOTE_TITLE = 'Dream lessons'
/** How MEMORY.md points to the lessons it has no room for. */
export const DREAM_NOTE_LINE = `${NOTE} — ${NOTE_TITLE}`
const NOTE_MARKER = '<!-- Rendered from Dream lessons in memory/ledger.jsonl -->'
const MARKER = '<!-- Dream ledger archive -->'
const END = '<!-- End Dream ledger archive -->'

function readBeginning(path: string, bytes: number): string {
  try {
    const file = fs.openSync(path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
    try {
      if (!fs.fstatSync(file).isFile()) {
        return ''
      }
      const buffer = Buffer.alloc(bytes)
      return buffer.toString('utf8', 0, fs.readSync(file, buffer, 0, bytes, 0))
    } finally {
      fs.closeSync(file)
    }
  } catch {
    return ''
  }
}

export function readDreamReferences(folder: string): string[] {
  const memory = join(folder, 'memory')
  const topics = [memory, join(memory, 'notes')].flatMap((dir) => {
    if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
      return []
    }
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter(
        (file) =>
          file.isFile() &&
          file.name.endsWith('.md') &&
          file.name !== 'archive.md' &&
          file.name !== DREAM_TOPIC_NAME
      )
      .map((file) => join(dir, file.name))
  })
  // MEMORY.md is represented by the folded ledger in the planning step.
  return [join(folder, 'SOUL.md'), ...topics.toSorted().slice(0, 16)].flatMap((path) =>
    parseBotMemoryFacts(readBeginning(path, 4096)).map(({ text }) => text)
  )
}

const dateLine = (entry: MemoryEntry) =>
  `- [${entry.id}] ${entry.createdAt.slice(0, 10)} ${entry.text}`

export function renderDreamFiles(
  dir: string,
  state: FoldedLedger,
  options: NonNullable<Parameters<typeof renderMemoryMarkdown>[1]>,
  write: (dir: string, path: string, content: string) => void
) {
  const archive = join(dir, 'memory', 'archive.md')
  const archiveStat = fs.lstatSync(archive, { throwIfNoEntry: false })
  const lines = [...state.entries.values()].flatMap((entry) => {
    if (containsMemorySecret(entry.text)) {
      return []
    }
    const successor = entry.supersededBy ? state.entries.get(entry.supersededBy) : undefined
    if (entry.status === 'superseded' && successor?.source?.startsWith('dream:')) {
      return [`${dateLine(entry)} · Replaced by ${entry.supersededBy}`]
    }
    if (entry.status === 'archived' && entry.source !== 'legacy-archive') {
      return [
        `${dateLine(entry)} · ${entry.supersededBy ? `Merged into ${entry.supersededBy}` : 'Archived'}`
      ]
    }
    return []
  })
  const previous = archiveStat?.isFile() ? fs.readFileSync(archive, 'utf8') : ''
  const start = previous.indexOf(MARKER)
  const finish = start === -1 ? -1 : previous.indexOf(END, start + MARKER.length)
  const legacy =
    finish === -1 ? previous : previous.slice(0, start) + previous.slice(finish + END.length)
  const next = lines.length
    ? `${legacy.trimEnd()}\n\n${MARKER}\n${lines.join('\n')}\n${END}\n`.trimStart()
    : legacy.trimEnd()
  if ((!archiveStat || archiveStat.isFile()) && next !== previous) {
    write(dir, archive, next ? `${next.trimEnd()}\n` : '')
  }
  const initial = renderMemoryMarkdown(state, options)
  const shown = new Set(initial.shownIds)
  const omitted = state.active.filter((e) => !shown.has(e.id) && e.source?.startsWith('dream:'))
  const topic = join(dir, NOTE)
  const hasGeneratedTopic = readBeginning(topic, 128).startsWith(NOTE_MARKER)
  if (!omitted.length) {
    if (hasGeneratedTopic) {
      fs.rmSync(topic, { force: true })
    }
    return initial
  }
  if (!hasGeneratedTopic && fs.existsSync(topic)) {
    return initial
  }
  const notes = [{ path: NOTE, title: NOTE_TITLE }, ...(options.notes ?? [])]
  const rendered = renderMemoryMarkdown(state, { ...options, notes })
  const included = new Set(rendered.shownIds)
  const details = state.active.filter((e) => !included.has(e.id) && e.source?.startsWith('dream:'))
  write(dir, topic, `${NOTE_MARKER}\n# Dream lessons\n\n${details.map(dateLine).join('\n')}\n`)
  return rendered
}
