// A bot chat's turn end: receipts the bot's own committed SOUL.md and MEMORY.md writes and records
// every other change, so the next turn hears of what it did not write itself.
import { join } from 'node:path'
import type { StructuredAgentSessionTurnContext } from '../native-chat/agent-session-wire/structured-agent-session-turn-context'
import { botMemoryChange, isEmptyBotMemoryChange } from '../../shared/bot-memory-lines'
import {
  type BotMemoryTopics,
  botMemoryTopicsKey,
  botMemoryKnown,
  botTurnFingerprint as fingerprint
} from './bot-turn-memory-update'
import type { BotFirstRun } from './bot-turn-context-types'
import type { BotTurnGiven as Given } from './bot-turn-given'
import { writesHomeFile } from './bot-turn-source'
import { besideTurn, type BotChatJournal, ownerOpened, turnOpenedAt, turnRows } from './bot-turn-rows'
import type { BotHomeFilesystem } from './bot-home'
import { type BotMemoryRecord, tagBotMemoryFile } from './bot-memory-record'
import { readdGuard } from './bot-memory-readd-guard'
import { writeBotTurnMemoryReceipt } from './bot-turn-memory-receipt'

export type BotTurnFilesystem = Pick<BotHomeFilesystem, 'readText' | 'replaceText' | 'writeText'> &
  Partial<Pick<BotHomeFilesystem, 'listNames' | 'statFile' | 'makeDirectory'>>

export type BotTurnEndDeps = {
  fs: BotTurnFilesystem
  firstRun: BotFirstRun
  chats: BotChatJournal
  record: Pick<BotMemoryRecord, 'changedBesides' | 'after' | 'noted' | 'history' | 'version'>
  given: ReadonlyMap<string, Given>
  update: (sessionId: string, fields: Partial<Omit<Given, 'botId' | 'folder'>>) => void
  readTopics: (folder: string) => Promise<BotMemoryTopics>
}

type TurnEnded = NonNullable<StructuredAgentSessionTurnContext['turnEnded']>

// The bot's own SOUL.md or MEMORY.md edit is what its next turn already knows; any other change
// stays unrecorded so the next turn sends it. A MEMORY.md change made during the turn is the
// bot's own, however it wrote it, unless Knotport saw another writer: a record change (another
// chat's turn end, Settings, Forget, Undo, tidy-up) or a turn of another chat running beside it.
// One made before the turn started is never its own. SOUL.md, which has no record, counts only
// the turn's edit rows.
export function recordBotTurnEndMemory(
  deps: BotTurnEndDeps,
  sessionId: string,
  turnId: string,
  readItems: Parameters<TurnEnded>[2],
  writeNote: Parameters<TurnEnded>[3]
): void {
  const { fs, firstRun, chats, record, given, update, readTopics } = deps
  const entry = given.get(sessionId)
  if (!entry) {
    return
  }
  const { memoryAtStart, topicsAtStart, receiptAtStart } = entry
  update(sessionId, { memoryAtStart: null, topicsAtStart: null, receiptAtStart: null })
  void record
    .after(
      entry.botId,
      async (recorded) => {
        const soul = await fs.readText(join(entry.folder, 'SOUL.md'))
        const since = given.get(sessionId)?.scannedThrough ?? entry.scannedThrough
        const journal = await readItems(since)
        const { items } = journal
        const turn = since === null ? items : items.filter((item) => item.sequence > since)
        // That turn's own opener: rows written since, such as a next turn's, are not this end's.
        if (ownerOpened(journal, turnId)) {
          firstRun.ownerTurnEnded(entry.botId, sessionId)
        }
        // The other conversations, read only when this end can take a fact into the shared
        // baseline: their outside turns may have written it.
        const own = { sessionId, scannedThrough: since, turn }
        const { label, alone } = besideTurn(own, turnOpenedAt(items, turnId), chats, () =>
          [...given]
            .filter(([id, other]) => id !== sessionId && other.botId === entry.botId)
            .map(([id, other]) => ({ sessionId: id, scannedThrough: other.scannedThrough }))
        )
        const edited = turnRows(journal, turnId, turn).some(
          ({ body }) => body.kind === 'tool-call' || body.kind === 'diff'
        )
        const topics = edited ? await readTopics(entry.folder) : new Map()
        // memory/ by the MEMORY.md rule, with no record: the turn's own when it ran alone, from
        // the files the agent had at its start.
        const hadTopics = given.get(sessionId)?.topics
        if (edited && hadTopics && botMemoryTopicsKey(hadTopics) === topicsAtStart) {
          if (botMemoryTopicsKey(topics) !== topicsAtStart && (await alone())) {
            update(sessionId, { topics })
          }
        }
        // Not known yet: everything in the file is new.
        const before = recorded ?? ''
        const keepOut = await readdGuard(fs, entry, record, turn)
        const tagged = await tagBotMemoryFile(fs, entry.folder, before, label, keepOut)
        await writeBotTurnMemoryReceipt(
          {
            botId: entry.botId,
            sessionId,
            turnId,
            items,
            before: receiptAtStart,
            memory: tagged?.text,
            topics,
            edited
          },
          record,
          alone,
          writeNote
        )
        if (!tagged) {
          return undefined
        }
        // Before the record knew the file, nothing it holds is this turn's; an empty change
        // writes no history row, so its source is never read.
        const change = recorded === null ? null : botMemoryChange(recorded, tagged.text)
        const by = !change || isEmptyBotMemoryChange(change) ? null : await label()
        // Read through the head: an empty window (a refused send's end names no turn row) must
        // not leave the mark at 0, which would make the next end's window the whole chat.
        const scanned =
          journal.head ?? items.reduce((max, item) => Math.max(max, item.sequence), 0)
        const botWrote = (name: 'SOUL.md' | 'MEMORY.md'): boolean =>
          since !== null && turn.some((item) => writesHomeFile(item.body, name))
        const memory = fingerprint(tagged.text)
        // Only a file the turn changed has anything to take; an unchanged one is already had.
        const changed =
          memoryAtStart !== null &&
          memory !== memoryAtStart &&
          // Not when facts were put back or kept out: its next turn is sent them.
          isEmptyBotMemoryChange(tagged.kept) &&
          edited
        const ranAlone = changed && (await alone())
        const now = given.get(sessionId) ?? entry
        const ownMemory =
          ranAlone &&
          now.memory !== null &&
          // The file at the turn's start was what the agent had.
          memoryAtStart === now.memory &&
          // This chat's own record changes (its Forget, its turn ends) are not another writer's.
          !record.changedBesides(entry.botId, sessionId, now.memoryRecord)
        update(sessionId, {
          scannedThrough: scanned,
          ...(botWrote('SOUL.md') ? { soul: fingerprint(soul) } : {}),
          ...(ownMemory
            ? {
                memory,
                memoryText: botMemoryKnown(now.memoryText, tagged.text),
                memoryRecord: record.version(entry.botId)
              }
            : {})
        })
        if (change) {
          record.noted(entry.botId, { kind: 'chat', sessionId, source: by }, change)
        }
        record.noted(entry.botId, { kind: 'kept', sessionId }, tagged.kept)
        return tagged.text
      },
      sessionId
    )
    .catch(() => {})
}
