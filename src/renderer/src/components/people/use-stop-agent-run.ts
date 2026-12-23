// Who may stop a bot's run from a chat, and stopping it. The server decides; this only keeps the control
// away from people it would refuse.
import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import type { AccountId } from '../../../../shared/conversations/people'
import type {
  ActiveAgentRunView,
  ChatError,
  ChatSnapshot,
  ConversationId,
  MessageView
} from '../../../../shared/conversations/chat-view'
import { translate } from '@/i18n/i18n'
import { chatErrorSentence, getChatClientStore, type ChatClientStore } from './chat-client-store'
import { useChatStoreSelection } from './use-chat-store-selection'

/** Words at a row's end that Stop takes the place of while it shows. The row is a `group/agent-run`. */
export const UNDER_STOP_CLASS =
  'transition-opacity group-has-[[data-stop-agent-run][aria-busy]]/agent-run:opacity-0 group-focus-within/agent-run:group-has-data-stop-agent-run/agent-run:opacity-0 group-hover/agent-run:group-has-data-stop-agent-run/agent-run:opacity-0 pointer-coarse:group-has-data-stop-agent-run/agent-run:opacity-0'

export type StoppableRunRef = { conversationId: ConversationId; runId: string }

/** Its bot's owner, whoever asked for it, and the group's owner and admins may stop a run. */
export function canStopAgentRun({
  run,
  viewerAccountId,
  groupMembers,
  recentMessages = []
}: {
  run: Pick<ActiveAgentRunView, 'ownerAccountId' | 'requesterAccountId' | 'triggerMessageId'>
  viewerAccountId: AccountId
  groupMembers?: readonly { accountId: AccountId; role: string; membershipState: string }[]
  /** Says who asked, where the run itself does not yet. */
  recentMessages?: readonly Pick<MessageView, 'serverId' | 'senderId' | 'senderKind'>[]
}): boolean {
  if (run.ownerAccountId === viewerAccountId || run.requesterAccountId === viewerAccountId) {
    return true
  }
  const member = groupMembers?.find(({ accountId }) => accountId === viewerAccountId)
  if (member?.membershipState === 'active' && member.role !== 'member') {
    return true
  }
  return (
    !run.requesterAccountId &&
    Boolean(run.triggerMessageId) &&
    recentMessages.some(
      ({ serverId, senderId, senderKind }) =>
        serverId === run.triggerMessageId && senderKind !== 'bot' && senderId === viewerAccountId
    )
  )
}

function viewerCanStop(
  snapshot: ChatSnapshot,
  store: ChatClientStore,
  target: StoppableRunRef | null
): boolean {
  if (!target || !store.api || snapshot.status !== 'ready') {
    return false
  }
  const { conversationId, runId } = target
  // A row may outlast its run while the reply arrives; there is nothing left to stop then.
  const run = snapshot.activeAgentRunsByConversation?.[conversationId]?.find(
    (entry) => entry.runId === runId
  )
  return (
    run !== undefined &&
    canStopAgentRun({
      run,
      viewerAccountId: snapshot.accountId,
      groupMembers: snapshot.groups?.find(({ id }) => id === conversationId)?.members,
      recentMessages: store.getRecentMessages(conversationId)
    })
  )
}

function stopErrorSentence(error: ChatError): string {
  if (error.kind === 'refused' && error.reason === 'forbidden') {
    return translate('conversations.run.stopForbidden', 'You can’t stop this bot’s work.')
  }
  if (error.kind === 'off' || error.kind === 'unreachable') {
    return chatErrorSentence(error)
  }
  return translate('conversations.run.stopFailed', 'Couldn’t stop the bot. Try again.')
}

export function useStopAgentRun(target: StoppableRunRef | null): {
  canStop: boolean
  stopping: boolean
  stop: () => Promise<void>
} {
  const conversationId = target?.conversationId ?? null
  const runId = target?.runId ?? null
  const { canStop } = useChatStoreSelection((snapshot, store) => ({
    canStop: viewerCanStop(snapshot, store, target)
  }))
  const [stoppingRunId, setStoppingRunId] = useState<string | null>(null)
  const stop = useCallback(async (): Promise<void> => {
    const { api } = getChatClientStore()
    if (!api || !conversationId || !runId) {
      return
    }
    setStoppingRunId(runId)
    try {
      const stopped = await api.cancelAgentRun({ conversationId, runId })
      if (!stopped.ok) {
        toast.error(stopErrorSentence(stopped.error))
      }
    } catch {
      toast.error(stopErrorSentence({ kind: 'unreachable' }))
    } finally {
      setStoppingRunId((current) => (current === runId ? null : current))
    }
  }, [conversationId, runId])
  return { canStop, stopping: runId !== null && stoppingRunId === runId, stop }
}
