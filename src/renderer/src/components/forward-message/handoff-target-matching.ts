import { botRefKey } from '@/lib/bot-hosts'
import type { AppState } from '@/store/types'
import {
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import type { Bot } from '../../../../shared/bot-types'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { Project } from '../../../../shared/project/project-types'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/workspace/identity/floating-workspace-id'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'

export type HandoffMatchReason =
  | 'sender'
  | 'mentioned'
  | 'conversation-member'
  | 'conversation-title'
  | 'project'
  | 'specialty'

export type HandoffBotCandidate = {
  kind: 'bot'
  id: string
  bot: Bot
  worktreeId: string
  workspacePath: string
  score: number
  matchReason: HandoffMatchReason | null
  purpose: string | null
}

export type HandoffSessionWorkerCandidate = {
  kind: 'session-worker'
  id: 'session-worker'
  worktreeId: string
  workspacePath: string
}

export type HandoffTargetCandidate = HandoffBotCandidate | HandoffSessionWorkerCandidate

export type HandoffTargetResolution = {
  recommendedTargetId: string
  bots: readonly HandoffBotCandidate[]
  sessionWorker: HandoffSessionWorkerCandidate
}

export type MatchHandoffTargetsInput = {
  messageText: string
  senderName?: string | null
  senderBotId?: string | null
  sourceLabel?: string | null
  conversationBotIds?: readonly string[]
  conversationBotNames?: readonly string[]
  bots: readonly Bot[]
  purposes?: ReadonlyMap<string, string>
  projects?: readonly Project[]
  folderWorkspaces?: readonly FolderWorkspace[]
  sessionWorkerWorkspace: { worktreeId: string; workspacePath: string }
}

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'this',
  'that',
  'from',
  'have',
  'into',
  'your',
  'about',
  'please',
  'need',
  'want',
  'make',
  'just',
  'here',
  'there',
  'when',
  'what',
  'how',
  'can',
  'you',
  'bot',
  'chat',
  'message',
  'help'
])

function normalizeText(value: string): string {
  return value.trim().toLowerCase()
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function containsWholePhrase(haystack: string, needle: string): boolean {
  const cleanNeedle = needle.trim().toLowerCase()
  if (cleanNeedle.length < 2) {
    return false
  }
  const escaped = escapeRegExp(cleanNeedle)
  // Support both ASCII word boundaries and non-ASCII/CJK boundaries.
  const pattern = new RegExp(
    `(^|[\\s@.,:;!?()[\\]{}"'\`/_-])${escaped}($|[\\s.,:;!?()[\\]{}"'\`/_-])`,
    'i'
  )
  return pattern.test(haystack)
}

function extractKeywords(text: string): Set<string> {
  const tokens = text
    .toLowerCase()
    .split(/[^a-z0-9\u4e00-\u9fff-]+/)
    .map((token) => token.trim())
    .filter((token) => token.length >= 3 && !STOP_WORDS.has(token))
  return new Set(tokens)
}

function resolveBotWorkspacePath(bot: Bot, folderWorkspaces: readonly FolderWorkspace[]): string {
  const folder = folderWorkspaces.find((fw) => fw.id === bot.folderWorkspaceId)
  return folder?.folderPath ?? bot.folder
}

/**
 * Scores and ranks Bots + a dedicated session-scoped worker for a handed-off message.
 * Matching is strictly runtime-independent: choosing a runtime never reroutes a handoff to
 * an unrelated Bot. When no Bot matches, recommends the dedicated session worker.
 */
export function matchHandoffTargets(input: MatchHandoffTargetsInput): HandoffTargetResolution {
  const {
    messageText,
    senderName,
    senderBotId,
    sourceLabel,
    conversationBotIds = [],
    conversationBotNames = [],
    bots,
    purposes = new Map<string, string>(),
    projects = [],
    folderWorkspaces = [],
    sessionWorkerWorkspace
  } = input

  const normalizedMessage = messageText.trim()
  const normalizedSender = senderName ? normalizeText(senderName) : ''
  const normalizedTitle = sourceLabel ? normalizeText(sourceLabel) : ''
  const memberBotIdSet = new Set(conversationBotIds)
  const memberBotNameSet = new Set(conversationBotNames.map(normalizeText).filter(Boolean))
  const contextKeywords = extractKeywords(`${normalizedMessage} ${sourceLabel ?? ''}`)
  const projectById = new Map(projects.map((project) => [project.id, project]))

  const rankedBots: HandoffBotCandidate[] = bots.map((bot) => {
    const key = botRefKey(bot)
    const botNameLower = normalizeText(bot.name)
    const purpose = purposes.get(key) ?? null
    const workspacePath = resolveBotWorkspacePath(bot, folderWorkspaces)
    let score = 0
    let matchReason: HandoffMatchReason | null = null

    const setReason = (reason: HandoffMatchReason): void => {
      if (matchReason === null) {
        matchReason = reason
      }
    }

    // 1. Message author is this Bot.
    if (
      (senderBotId && senderBotId === bot.id) ||
      (normalizedSender && normalizedSender === botNameLower)
    ) {
      score += 120
      setReason('sender')
    }

    // 2. Message explicitly @mentions or names this Bot.
    if (
      botNameLower.length >= 2 &&
      (normalizedMessage.toLowerCase().includes(`@${botNameLower}`) ||
        containsWholePhrase(normalizedMessage, bot.name))
    ) {
      score += 100
      setReason('mentioned')
    }

    // 3. Bot is an active member of this conversation.
    if (memberBotIdSet.has(bot.id) || memberBotNameSet.has(botNameLower)) {
      score += 70
      setReason('conversation-member')
    }

    // 4. Conversation title names this Bot.
    if (normalizedTitle && containsWholePhrase(normalizedTitle, bot.name)) {
      score += 60
      setReason('conversation-title')
    }

    // 5. Bot's project / folder name matches message or conversation title.
    const linkedProject = bot.projectId ? projectById.get(bot.projectId) : undefined
    const projectLabels = [linkedProject?.displayName, bot.folder].filter(
      (label): label is string => Boolean(label && label.trim().length >= 3)
    )
    if (
      projectLabels.some(
        (label) =>
          containsWholePhrase(normalizedMessage, label) ||
          (normalizedTitle.length > 0 && containsWholePhrase(normalizedTitle, label))
      )
    ) {
      score += 45
      setReason('project')
    }

    // 6. SOUL / specialty keyword overlap.
    if (purpose && contextKeywords.size > 0) {
      const purposeKeywords = extractKeywords(purpose)
      let overlap = 0
      for (const word of purposeKeywords) {
        if (contextKeywords.has(word)) {
          overlap += 1
        }
      }
      if (overlap > 0) {
        score += Math.min(40, overlap * 10)
        setReason('specialty')
      }
    }

    if (bot.paused && score > 0) {
      score = Math.max(1, score - 30)
    }

    return {
      kind: 'bot',
      id: key,
      bot,
      worktreeId: folderWorkspaceKey(bot.folderWorkspaceId),
      workspacePath,
      score,
      matchReason,
      purpose
    }
  })

  rankedBots.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score
    }
    if (a.bot.paused !== b.bot.paused) {
      return Number(a.bot.paused) - Number(b.bot.paused)
    }
    return a.bot.name.localeCompare(b.bot.name)
  })

  const sessionWorker: HandoffSessionWorkerCandidate = {
    kind: 'session-worker',
    id: 'session-worker',
    worktreeId: sessionWorkerWorkspace.worktreeId,
    workspacePath: sessionWorkerWorkspace.workspacePath
  }

  const bestBot = rankedBots[0]
  const recommendedTargetId = bestBot && bestBot.score > 0 ? bestBot.id : sessionWorker.id

  return {
    recommendedTargetId,
    bots: rankedBots,
    sessionWorker
  }
}

/**
 * Resolves a neutral workspace for a dedicated conversation-scoped agent worker or tool tab,
 * preferring an explicit conversation folder or non-Bot workspace so work never gets silently
 * filed under an unrelated Bot's sidebar tree.
 */
export function resolveSessionWorkerWorkspace(
  state: AppState,
  bots: readonly Bot[],
  preferredWorktreeId?: string | null,
  preferredWorkspacePath?: string | null
): { worktreeId: string; workspacePath: string } {
  const botHomeKeys = new Set<string>(bots.map((bot) => folderWorkspaceKey(bot.folderWorkspaceId)))

  const tryId = (candidateId: string | null | undefined) => {
    if (!candidateId) {
      return null
    }
    const known = state.getKnownWorktreeById(candidateId)
    if (known) {
      return { worktreeId: known.id, workspacePath: known.path }
    }
    return null
  }

  if (preferredWorktreeId) {
    const resolved = tryId(preferredWorktreeId)
    if (resolved) {
      return resolved
    }
    if (preferredWorkspacePath) {
      return { worktreeId: preferredWorktreeId, workspacePath: preferredWorkspacePath }
    }
  }

  // Prefer the active workspace ONLY when it is not another Bot's Home workspace.
  if (state.activeWorktreeId && !botHomeKeys.has(state.activeWorktreeId)) {
    const active = tryId(state.activeWorktreeId)
    if (active) {
      return active
    }
  }

  // Prefer a regular repository worktree over an unrelated Bot Home.
  const firstWorktree = Object.values(selectWorktreesByRepo(state)).flat()[0]
  if (firstWorktree) {
    return { worktreeId: firstWorktree.id, workspacePath: firstWorktree.path }
  }

  // Next, prefer a non-Bot folder workspace.
  const nonBotFolder = selectFolderWorkspaces(state).find(
    (folder) => !botHomeKeys.has(folderWorkspaceKey(folder.id))
  )
  if (nonBotFolder) {
    return {
      worktreeId: folderWorkspaceKey(nonBotFolder.id),
      workspacePath: nonBotFolder.folderPath
    }
  }

  // Last resort: synthetic floating workspace so dedicated session workers stay detached from unrelated Bots.
  return {
    worktreeId: FLOATING_TERMINAL_WORKTREE_ID,
    workspacePath: preferredWorkspacePath || ''
  }
}

/** Concise tab title for a handed-off message. */
export function buildHandoffTabTitle(
  messageText: string,
  botName: string | null,
  fallbackLabel: string
): string {
  const firstLine = messageText.replace(/\s+/g, ' ').trim().slice(0, 42)
  if (firstLine) {
    const snippet = messageText.trim().length > 42 ? `${firstLine}…` : firstLine
    return botName ? `${botName} · ${snippet}` : snippet
  }
  return botName ? `${botName} · ${fallbackLabel}` : fallbackLabel
}
