import type { AutomationRun } from '../../shared/automations/history/automation-run'
import type { BotChatOrigin } from '../../shared/bots/bot-chat-tree'
import type { AgentSessionRecordReader } from '../runtime/orchestration/addressing/session-lineage/structured-session-lineage'

const AUTOMATION_RUN_TITLE_RE = /^(.+?)\s+run\s+\d+$/i

export type BotChatResolvedOrigin = { origin: BotChatOrigin; label?: string; title?: string }

export function automationNameFromRunTitle(title: string): string | undefined {
  const name = AUTOMATION_RUN_TITLE_RE.exec(title.trim())?.[1]?.trim()
  return name || undefined
}

export function automationOriginForRun(
  run: Pick<AutomationRun, 'title'>,
  automationName?: string
): BotChatResolvedOrigin {
  const label = automationName ?? automationNameFromRunTitle(run.title)
  return { origin: 'automation', ...(label ? { label, title: label } : {}) }
}

/** Identifies persisted automation-run chats from their opening journal origin or legacy `run N`
 *  title when the automation was deleted or older runs rotated out of retention. */
export function resolveFallbackAutomationOrigin(
  store: Pick<AgentSessionRecordReader, 'automationRunOrigin' | 'isSessionInBackground'>,
  rowId: string,
  sessionId: string,
  title: string | null | undefined,
  automationNames: ReadonlySet<string> | undefined
): BotChatResolvedOrigin | undefined {
  const journal = store.automationRunOrigin?.(rowId) ?? store.automationRunOrigin?.(sessionId)
  if (journal) {
    return { origin: 'automation', ...journal }
  }
  if (!title) {
    return undefined
  }
  const name = automationNameFromRunTitle(title)
  if (!name) {
    return undefined
  }
  if (store.isSessionInBackground?.(rowId) === true || automationNames?.has(name.toLowerCase())) {
    return { origin: 'automation', label: name, title: name }
  }
  return undefined
}
