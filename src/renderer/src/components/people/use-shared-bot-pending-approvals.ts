import { translate } from '@/i18n/i18n'
// Renderer subscription store for owner-local shared Bot approval prompts.
// Shares a single IPC listener across active DM, Group, Private Mode, and Right-Sidebar Home views.
import { useCallback, useMemo, useSyncExternalStore } from 'react'
import type {
  SharedBotApprovalRespondInput,
  SharedBotApprovalRespondResult,
  SharedBotPendingApproval
} from '../../../../shared/bots/shared-bot-pending-approvals'

const EMPTY_APPROVALS: readonly SharedBotPendingApproval[] = []

let cachedApprovals: readonly SharedBotPendingApproval[] = EMPTY_APPROVALS
let ipcUnsubscribe: (() => void) | null = null
let hydrated = false
const listeners = new Set<() => void>()

function emitChange(): void {
  for (const listener of listeners) {
    listener()
  }
}

function setApprovals(next: readonly SharedBotPendingApproval[]): void {
  cachedApprovals = next
  emitChange()
}

function ensureSubscribed(): void {
  const api = window.api?.sharedBotApprovals
  if (!api) {
    return
  }
  if (!ipcUnsubscribe) {
    ipcUnsubscribe = api.onChanged((next) => {
      hydrated = true
      setApprovals(next)
    })
  }
  if (!hydrated) {
    hydrated = true
    void api
      .list()
      .then((initial) => {
        if (Array.isArray(initial)) {
          setApprovals(initial)
        }
      })
      .catch(() => {
        hydrated = false
      })
  }
}

function subscribeStore(listener: () => void): () => void {
  listeners.add(listener)
  ensureSubscribed()
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      ipcUnsubscribe?.()
      ipcUnsubscribe = null
      hydrated = false
    }
  }
}

function getSnapshot(): readonly SharedBotPendingApproval[] {
  return cachedApprovals
}

export async function respondToSharedBotApproval(
  input: SharedBotApprovalRespondInput
): Promise<SharedBotApprovalRespondResult> {
  const api = window.api?.sharedBotApprovals
  if (!api) {
    return {
      ok: false,
      error: translate('people.chat.approvalUnavailable', 'Approval bridge unavailable.')
    }
  }
  try {
    const result = await api.respond(input)
    if (result.ok) {
      setApprovals(
        cachedApprovals.filter(
          (entry) => !(entry.sessionId === input.sessionId && entry.promptId === input.promptId)
        )
      )
    }
    return result
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Could not send approval response.'
    }
  }
}

export function useSharedBotPendingApprovals(
  conversationIds?: string | readonly (string | null | undefined)[] | null
): {
  approvals: readonly SharedBotPendingApproval[]
  respond: (input: SharedBotApprovalRespondInput) => Promise<SharedBotApprovalRespondResult>
} {
  const allApprovals = useSyncExternalStore(subscribeStore, getSnapshot, () => EMPTY_APPROVALS)
  const scopeKey = useMemo(() => {
    if (!conversationIds) {
      return ''
    }
    if (typeof conversationIds === 'string') {
      return conversationIds
    }
    return conversationIds.filter((id): id is string => Boolean(id)).join('\0')
  }, [conversationIds])

  const approvals = useMemo(() => {
    if (!scopeKey || allApprovals.length === 0) {
      return EMPTY_APPROVALS
    }
    const allowed = new Set(scopeKey.split('\0'))
    const matched = allApprovals.filter((entry) => allowed.has(entry.conversationId))
    return matched.length > 0 ? matched : EMPTY_APPROVALS
  }, [allApprovals, scopeKey])

  const respond = useCallback(
    (input: SharedBotApprovalRespondInput) => respondToSharedBotApproval(input),
    []
  )

  return { approvals, respond }
}

export function resetSharedBotPendingApprovalsStoreForTest(): void {
  ipcUnsubscribe?.()
  ipcUnsubscribe = null
  hydrated = false
  cachedApprovals = EMPTY_APPROVALS
  listeners.clear()
}
