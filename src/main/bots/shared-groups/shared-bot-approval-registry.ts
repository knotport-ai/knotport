// Owner-local registry for pending approval/question prompts raised by Bots running inside
// People 1:1 DMs, Unified Groups, and Private Mode chats. Entries stay strictly inside this
// owner's desktop process and are never sent to knotport-server or exposed to non-owner peers.
import type {
  AgentJournalApprovalItem,
  AgentJournalQuestion,
  AgentJournalQuestionItem,
  AgentJournalRenderItem
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import { agentSessionPromptQuestions } from '../../../shared/agent-session/requests/prompts/agent-session-question-answer'
import type {
  SharedBotNonOwnerDecision,
  SharedBotPendingApproval,
  SharedBotPendingApprovalOption
} from '../../../shared/bots/shared-bot-pending-approvals'

export type NonOwnerPreExecutionResponse = {
  decision: SharedBotNonOwnerDecision
  guidance?: string
}

function entryKey(sessionId: string, promptId: string): string {
  return `${sessionId}:${promptId}`
}

function mapApprovalOptions(
  body: AgentJournalApprovalItem
): SharedBotPendingApprovalOption[] | undefined {
  if (body.options.length === 0) {
    return undefined
  }
  return body.options.map((option) => ({
    id: option.id,
    label: option.label,
    ...(option.recommended !== undefined ? { recommended: option.recommended } : {}),
    ...(option.intent ? { kind: option.intent } : {}),
    ...(option.description?.trim() ? { description: option.description.trim() } : {})
  }))
}

function extractQuestionFields(body: AgentJournalQuestionItem): {
  title: string
  detail?: string
  options?: readonly SharedBotPendingApprovalOption[]
  freeTextQuestionId?: string
  freeTextPlaceholder?: string
} {
  const questions = agentSessionPromptQuestions(body)
  const first = questions[0]
  if (questions.length === 1 && first) {
    const options: SharedBotPendingApprovalOption[] = first.options.map((option) => ({
      id: option.id,
      label: option.label,
      ...(option.recommended !== undefined ? { recommended: option.recommended } : {}),
      ...(option.description?.trim() ? { description: option.description.trim() } : {})
    }))
    return {
      title: first.question.trim() || body.question.trim() || 'Bot needs your input',
      ...(first.header?.trim() ? { detail: first.header.trim() } : {}),
      ...(options.length > 0 ? { options } : {}),
      ...(first.freeTextQuestionId ? { freeTextQuestionId: first.freeTextQuestionId } : {}),
      ...(first.freeTextInput?.placeholder?.trim()
        ? { freeTextPlaceholder: first.freeTextInput.placeholder.trim() }
        : {})
    }
  }
  const detail =
    questions.length > 1
      ? questions.map((question, index) => `${index + 1}. ${question.question}`).join('\n')
      : undefined
  const options: SharedBotPendingApprovalOption[] = body.options.map((option) => ({
    id: option.id,
    label: option.label,
    ...(option.recommended !== undefined ? { recommended: option.recommended } : {}),
    ...(option.description?.trim() ? { description: option.description.trim() } : {})
  }))
  return {
    title: first?.question.trim() || body.question.trim() || 'Bot needs your input',
    ...(detail ? { detail } : {}),
    ...(options.length > 0 ? { options } : {}),
    ...(body.freeTextQuestionId ? { freeTextQuestionId: body.freeTextQuestionId } : {}),
    ...(body.freeTextInput?.placeholder?.trim()
      ? { freeTextPlaceholder: body.freeTextInput.placeholder.trim() }
      : {})
  }
}

export type BuildSharedBotPendingApprovalArgs = {
  sessionId: string
  promptId: string
  botId: string
  botName: string
  conversationId: string
  runId?: string
  item?: AgentJournalRenderItem
  createdAt?: number
}

export type ScopedSharedBotPendingApproval = SharedBotPendingApproval & {
  ownerAccountId?: string
  ownerRequest?: boolean
  questions?: readonly AgentJournalQuestion[]
}

export function buildSharedBotPendingApproval(
  args: BuildSharedBotPendingApprovalArgs
): SharedBotPendingApproval {
  const createdAt = args.createdAt ?? Date.now()
  const base = {
    sessionId: args.sessionId,
    promptId: args.promptId,
    botId: args.botId,
    botName: args.botName,
    conversationId: args.conversationId,
    ...(args.runId ? { runId: args.runId } : {}),
    createdAt
  }
  const body = args.item?.body
  if (body?.kind === 'approval') {
    const title =
      body.title.trim() ||
      body.displayName?.trim() ||
      (body.toolName ? `Approve ${body.toolName}` : 'Approve tool action')
    const detail =
      body.detail?.trim() || body.description?.trim() || body.decisionReason?.trim() || undefined
    const toolName = body.toolName?.trim() || body.displayName?.trim() || undefined
    const options = mapApprovalOptions(body)
    return {
      ...base,
      kind: 'approval',
      title,
      ...(detail ? { detail } : {}),
      ...(toolName ? { toolName } : {}),
      ...(options ? { options } : {})
    }
  }
  if (body?.kind === 'question') {
    return {
      ...base,
      kind: 'question',
      ...extractQuestionFields(body)
    }
  }
  return {
    ...base,
    kind: 'approval',
    title: 'Waiting for owner approval'
  }
}

export class SharedBotPendingApprovalRegistry {
  private readonly entries = new Map<string, ScopedSharedBotPendingApproval>()
  private readonly localResolvers = new Map<
    string,
    (response: NonOwnerPreExecutionResponse) => void
  >()
  private readonly listeners = new Set<
    (approvals: readonly ScopedSharedBotPendingApproval[]) => void
  >()

  get(sessionId: string, promptId: string): ScopedSharedBotPendingApproval | undefined {
    return this.entries.get(entryKey(sessionId, promptId))
  }

  upsert(entry: ScopedSharedBotPendingApproval): void {
    const key = entryKey(entry.sessionId, entry.promptId)
    const existing = this.entries.get(key)
    const next: ScopedSharedBotPendingApproval = existing
      ? { ...entry, createdAt: existing.createdAt }
      : entry
    this.entries.set(key, next)
    this.emit()
  }

  registerLocalApproval(
    entry: ScopedSharedBotPendingApproval,
    onResolve: (response: NonOwnerPreExecutionResponse) => void
  ): () => void {
    const key = entryKey(entry.sessionId, entry.promptId)
    const existing = this.entries.get(key)
    this.entries.set(key, existing ? { ...entry, createdAt: existing.createdAt } : entry)
    this.localResolvers.set(key, onResolve)
    this.emit()
    return () => {
      const removedEntry = this.entries.delete(key)
      const removedResolver = this.localResolvers.delete(key)
      if (removedEntry || removedResolver) {
        this.emit()
      }
    }
  }

  hasLocalResolver(sessionId: string, promptId: string): boolean {
    return this.localResolvers.has(entryKey(sessionId, promptId))
  }

  resolveLocalApproval(
    sessionId: string,
    promptId: string,
    response: NonOwnerPreExecutionResponse
  ): boolean {
    const key = entryKey(sessionId, promptId)
    const resolver = this.localResolvers.get(key)
    if (!resolver) {
      return false
    }
    this.localResolvers.delete(key)
    this.entries.delete(key)
    this.emit()
    resolver(response)
    return true
  }

  remove(sessionId: string, promptId: string): boolean {
    const key = entryKey(sessionId, promptId)
    const removed = this.entries.delete(key)
    this.localResolvers.delete(key)
    if (removed) {
      this.emit()
    }
    return removed
  }

  clearSession(sessionId: string): boolean {
    let removed = false
    for (const [key, value] of this.entries) {
      if (value.sessionId === sessionId) {
        this.entries.delete(key)
        this.localResolvers.delete(key)
        removed = true
      }
    }
    if (removed) {
      this.emit()
    }
    return removed
  }

  clearAll(): void {
    if (this.entries.size === 0 && this.localResolvers.size === 0) {
      return
    }
    this.entries.clear()
    this.localResolvers.clear()
    this.emit()
  }

  list(conversationId?: string): ScopedSharedBotPendingApproval[] {
    const items = [...this.entries.values()]
    const filtered = conversationId
      ? items.filter((entry) => entry.conversationId === conversationId)
      : items
    return filtered.sort((a, b) => a.createdAt - b.createdAt)
  }

  subscribe(listener: (approvals: readonly ScopedSharedBotPendingApproval[]) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  refreshVisibility(): void {
    if (this.entries.size > 0) {
      this.emit()
    }
  }

  private emit(): void {
    const snapshot = this.list()
    for (const listener of this.listeners) {
      listener(snapshot)
    }
  }
}

export const sharedBotPendingApprovals = new SharedBotPendingApprovalRegistry()

export function recordSharedBotPendingApproval(
  args: BuildSharedBotPendingApprovalArgs & { ownerAccountId: string; ownerRequest: boolean }
): void {
  const body = args.item?.body
  sharedBotPendingApprovals.upsert({
    ...buildSharedBotPendingApproval(args),
    ownerAccountId: args.ownerAccountId,
    ownerRequest: args.ownerRequest,
    ...(body?.kind === 'question' ? { questions: agentSessionPromptQuestions(body) } : {})
  })
}
