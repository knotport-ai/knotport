// A running bot chat hears of outside SOUL.md / MEMORY.md changes and re-materializes
// MEMORY.md if a bot edits the generated view directly instead of using `knotport bot memory`.
import { join } from 'node:path'
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { fenceQuotedText } from '../../shared/quoted-text-fence'
import type { BotCodeWork } from '../../shared/bots/bot-code-work'
import { botContextNoteBody, type BotContextChange } from '../../shared/bots/bot-context-note'
import type { BotHomeFilesystem } from './bot-home'
import type { BotRecentChatsSection } from './bot-recent-chats'
import { type BotTurnNoteRead, withNoteGiven } from './bot-active-work'
import {
  type BotTurnLinkedSkills,
  linkedProjectsKey,
  linkedSkillsUpdate as skillsUpdate,
  NO_BOT_TURN_LINKED_SKILLS,
  relinkedSkills
} from './bot-turn-linked-skills'
import type { BotTurnContext, BotFirstRun, Held } from './bot-turn-context-types'
import type { StructuredAgentSessionTurnContextPlan as TurnPlan } from '../native-chat/agent-session-wire/structured-agent-session-turn-context'
import { botLaunchedInstructions, withBotRulesUpdate } from './bot-turn-rules-update'
import { type BotMeterReadings, createBotTurnMeters } from './bot-turn-meter'
import {
  botTurnFingerprint as fingerprint,
  type BotTurnGiven as Given,
  launchedBotTurnGiven
} from './bot-turn-given'
import { NO_BOT_CHAT_JOURNAL, ownerOpened, turnCompacted } from './bot-turn-rows'
import { writesHomeFile } from './bot-turn-source'
import { quotedBotMemory, readBotHomeFiles } from './bot-preamble'
import { BotMemoryLedgerStore } from './memory/ledger-store'

export { BOT_MEMORY_UPDATED_NOTE } from '../../shared/bot-memory/views'
export type { BotTurnContext, BotFirstRun } from './bot-turn-context-types'
export type { BotMeterReadings } from './bot-turn-meter'

type BotTurnFilesystem = Pick<BotHomeFilesystem, 'readText' | 'replaceText' | 'writeText'> &
  Partial<Pick<BotHomeFilesystem, 'listNames' | 'statFile' | 'makeDirectory'>>

const NO_FIRST_RUN: BotFirstRun = { rules: () => null, ownerTurnEnded: () => {} }

function botSoulUpdateText(soul: string | null): string {
  return `[Knotport: SOUL.md changed since your last turn; here is the current file.]\n${fenceQuotedText(soul?.trim() || '(empty)')}`
}

export function createBotTurnContext(
  fs: BotTurnFilesystem,
  firstRun: BotFirstRun = NO_FIRST_RUN,
  _chats = NO_BOT_CHAT_JOURNAL,
  workNote: (
    sessionId: string,
    message: AgentJournalMessageItem,
    botId: string
  ) => Promise<string | null> = async () => null,
  record: Pick<
    BotMemoryLedgerStore,
    'version' | 'handleTurnEndMemoryCheck' | 'reconcileIdleOwnerEdit'
  > = new BotMemoryLedgerStore(),
  linkedSkills: BotTurnLinkedSkills = NO_BOT_TURN_LINKED_SKILLS,
  recentChats: (
    botId: string,
    sessionId: string
  ) => Promise<BotRecentChatsSection | null> = async () => null,
  unansweredQuestionNote: BotTurnNoteRead = async () => null,
  currentBotName: (botId: string) => string | null = () => null,
  meterReadings: (sessionId: string) => Promise<BotMeterReadings | null> = async () => null,
  clock: () => number = Date.now,
  repoContext: (
    botId: string,
    sessionId: string,
    message: AgentJournalMessageItem
  ) => Promise<string | null> = async () => null,
  currentCodeWork: (botId: string) => BotCodeWork | null = () => null
): BotTurnContext {
  const given = new Map<string, Given>()
  const pendingHints = new Map<string, string>()

  const update = (sessionId: string, fields: Partial<Omit<Given, 'botId' | 'folder'>>): void => {
    const entry = given.get(sessionId)
    if (entry) {
      given.set(sessionId, { ...entry, ...fields })
    }
  }
  const relinked = async (sessionId: string, entry: Given): Promise<Given> => {
    const next = await relinkedSkills(linkedSkills, sessionId, entry)
    if (next) {
      update(sessionId, next)
    }
    return given.get(sessionId) ?? entry
  }
  const meters = createBotTurnMeters(meterReadings, clock)
  const withRules = async (sessionId: string, entry: Given, held: Held, plan: TurnPlan | null) => {
    const name = currentBotName(entry.botId) ?? entry.knotportRules.name
    const meter = await meters.next(sessionId)
    const { meter: _given, ...rules } = entry.knotportRules
    const codeWork = currentCodeWork(entry.botId)
    const block = (codeWork && rules.blockFor?.(codeWork)) ?? rules.block
    return withBotRulesUpdate(
      { ...rules, block, name, ...(meter ? { meter } : {}) },
      held,
      plan,
      (knotportRules) => update(sessionId, { knotportRules })
    )
  }

  return {
    launched: (sessionId, botId, folder, files, delivered, knotportRules) => {
      meters.launched(sessionId)
      given.set(
        sessionId,
        launchedBotTurnGiven({
          botId,
          folder,
          files,
          delivered,
          memoryRecord: record.version(botId),
          skillProjects: linkedProjectsKey(linkedSkills.launchScanned(sessionId)),
          knotportRules,
          prior: given.get(sessionId)
        })
      )
    },
    linkedSkillsLaunched: (sessionId, section, delivered) =>
      update(sessionId, { skillsNow: section, skills: delivered ? fingerprint(section) : null }),
    launchedInstructions: (sessionId) => {
      const entry = given.get(sessionId)
      return entry ? botLaunchedInstructions(entry.knotportRules) : null
    },
    launchUpdate: async (sessionId, message, held) => {
      const stored = given.get(sessionId)
      if (!stored) {
        return null
      }
      await record.reconcileIdleOwnerEdit(stored.botId, stored.folder).catch(() => undefined)
      const [entry, unanswered] = await Promise.all([
        relinked(sessionId, stored),
        unansweredQuestionNote(sessionId, stored.botId, message).catch(() => null)
      ])
      const rules = firstRun.rules(stored.botId, sessionId)
      const skillsNow = skillsUpdate(entry)
      const text = [rules, skillsNow?.text, unanswered?.text].filter(Boolean)
      const taken = withNoteGiven(unanswered, () =>
        skillsNow ? update(sessionId, { skills: skillsNow.skills }) : undefined
      )
      const plan = text.length === 0 ? null : { text: text.join('\n\n'), given: taken }
      return withRules(sessionId, entry, held, plan)
    },
    plan: async (sessionId, message, held, clientMessageId) => {
      const stored = given.get(sessionId)
      if (!stored) {
        return null
      }
      await record.reconcileIdleOwnerEdit(stored.botId, stored.folder).catch(() => undefined)
      const [entry, files, work, recent, unanswered, repos] = await Promise.all([
        relinked(sessionId, stored),
        readBotHomeFiles(fs, stored.folder),
        workNote(sessionId, message, stored.botId).catch(() => null),
        recentChats(stored.botId, sessionId).catch(() => null),
        unansweredQuestionNote(sessionId, stored.botId, message, clientMessageId).catch(() => null),
        repoContext(stored.botId, sessionId, message).catch(() => null)
      ])
      const soul = fingerprint(files.soul)
      const memory = fingerprint(files.memory)
      const memoryRecord = record.version(entry.botId)
      const skillsNow = skillsUpdate(entry)
      const rules = firstRun.rules(entry.botId, sessionId)
      const hint = pendingHints.get(sessionId) ?? null
      const memoryNow = memory !== entry.memory ? quotedBotMemory(files.memory) : null
      const others = recent && recent.key !== entry.recentChats ? recent.text : null
      const checkouts = repos ? fingerprint(repos) : entry.checkouts
      const reposNow = checkouts !== entry.checkouts ? repos : null
      const soulNow = soul !== entry.soul ? botSoulUpdateText(files.soul) : null
      const hadSoul = entry.soul ?? entry.lastHad.soul
      const hadMemory = entry.memory ?? entry.lastHad.memory
      const changed: BotContextChange[] = [
        ...(soul !== hadSoul ? ['soul' as const] : []),
        ...(memoryNow && memory !== hadMemory ? ['memory' as const] : [])
      ]
      const workNotes = [work, unanswered?.text].filter(Boolean)
      const updates = [hint, soulNow, memoryNow, skillsNow?.text, others, reposNow].filter(Boolean)
      if (updates.length === 0 && !rules && workNotes.length === 0) {
        return withRules(sessionId, entry, held, null)
      }
      return withRules(sessionId, entry, held, {
        text: [...(rules ? [rules] : []), ...updates, ...workNotes].join('\n\n'),
        ...(changed.length > 0
          ? { note: botContextNoteBody({ botId: entry.botId, changed }) }
          : {}),
        given: withNoteGiven(unanswered, () => {
          pendingHints.delete(sessionId)
          update(sessionId, {
            soul,
            memory,
            memoryRecord,
            checkouts,
            ...(recent ? { recentChats: recent.key } : {}),
            ...(skillsNow ? { skills: skillsNow.skills } : {})
          })
        })
      })
    },
    handedOver: (sessionId) => {
      pendingHints.delete(sessionId)
    },
    turnEnded: (sessionId, turnId, readItems) => {
      const entry = given.get(sessionId)
      if (!entry) {
        return
      }
      void (async () => {
        const since = given.get(sessionId)?.scannedThrough ?? entry.scannedThrough
        const journal = await readItems(since)
        const { items } = journal
        const turn = since === null ? items : items.filter((item) => item.sequence > since)
        if (ownerOpened(journal, turnId)) {
          firstRun.ownerTurnEnded(entry.botId, sessionId)
        }
        const check = await record.handleTurnEndMemoryCheck(entry.botId, entry.folder)
        if (check.hint) {
          pendingHints.set(sessionId, `[Knotport: ${check.hint}]`)
        }
        const scanned = journal.head ?? items.reduce((max, item) => Math.max(max, item.sequence), 0)
        const wroteSoul =
          since !== null && turn.some((item) => writesHomeFile(item.body, 'SOUL.md'))
        const soul = wroteSoul ? await fs.readText(join(entry.folder, 'SOUL.md')) : null
        update(sessionId, {
          scannedThrough: scanned,
          ...(wroteSoul ? { soul: fingerprint(soul) } : {}),
          // A compaction may drop what the other chats did: the next turn hears it again.
          ...(turnCompacted(journal, turnId) ? { recentChats: null } : {})
        })
      })().catch(() => {})
    }
  }
}
