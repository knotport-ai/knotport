// Full access is the person's standing yes: Knotport answers each approval its agent still raises,
// also in a reply that started under an earlier mode, and the answered prompt reads as one quiet line.
// Confined chats never reach Full access; person-only prompts (a sign-in) stay with the person.
import { structuredAgentSessionPayloadFingerprint } from '../../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { FULL_ACCESS_APPROVAL_CALLER } from '../../../../shared/agent-session/requests/prompts/agent-session-approval-record'
import type { StructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { structuredAgentSessionImmediatePermission } from '../../../native-chat/agent-session-wire/options/structured-agent-session-launch-permission'
import { mintAgentSessionOperationId } from '../../orchestration/mailbox/structured-pointer/structured-pointer-operation-id'

type FullAccessApprovalHost = Pick<
  StructuredAgentSessionHost,
  'deps' | 'approvalPrompt' | 'respondToPrompt' | 'subscribeTurnCompletions'
>

async function approveUnderFullAccess(
  host: FullAccessApprovalHost,
  confined: (sessionId: string) => boolean,
  sessionId: string,
  itemId: string
): Promise<void> {
  const record = host.deps.store.getRecord(sessionId)
  if (
    !record ||
    confined(sessionId) ||
    structuredAgentSessionImmediatePermission(host.deps, record) !== 'full-access'
  ) {
    return
  }
  const item = await host.approvalPrompt(sessionId, itemId)
  const prompt = item?.body.kind === 'approval' ? item.body : null
  const allow = prompt?.options.filter((option) => option.intent === 'allow_once') ?? []
  const fence = host.deps.store.getConversation(sessionId)?.currentFence
  if (
    !item ||
    prompt?.resolution.state !== 'pending' ||
    prompt.personOnly ||
    allow.length !== 1 ||
    fence === undefined
  ) {
    return
  }
  const fields = { itemId, expectedRevision: item.revision, optionId: allow[0].id }
  await host.respondToPrompt(
    { callerKey: FULL_ACCESS_APPROVAL_CALLER },
    {
      envelope: {
        sessionId,
        clientOperationId: mintAgentSessionOperationId(Date.now()),
        expectedRuntimeFence: fence,
        payloadFingerprint: structuredAgentSessionPayloadFingerprint({
          method: 'agentSession.respondTo:approval',
          sessionId,
          fields
        })
      },
      kind: 'approval',
      ...fields
    }
  )
}

export function installStructuredAgentSessionFullAccessApprovals(
  host: FullAccessApprovalHost,
  confined: (sessionId: string) => boolean
): void {
  const open = new Map<string, Set<string>>()
  const answering = new Set<string>()
  const answer = (sessionId: string, itemId: string): void => {
    const key = `${sessionId}\u0000${itemId}`
    if (answering.has(key)) {
      return
    }
    answering.add(key)
    void approveUnderFullAccess(host, confined, sessionId, itemId)
      .catch((error: unknown) => {
        host.deps.logger.warn('answering an approval under Full access failed', {
          scope: 'full-access',
          sessionId,
          error
        })
      })
      .finally(() => answering.delete(key))
  }
  const approveOpen = (sessionId: string): void => {
    for (const itemId of open.get(sessionId) ?? []) {
      answer(sessionId, itemId)
    }
  }
  host.subscribeTurnCompletions({
    id: 'host-full-access-approvals',
    includePrompts: true,
    emit: (event) => {
      if (event.type === 'prompt') {
        const { sessionId, promptId } = event.prompt
        open.set(sessionId, (open.get(sessionId) ?? new Set()).add(promptId))
        answer(sessionId, promptId)
      }
    },
    // Restores and answered prompts restate what is still open.
    onState: ({ sessionId, pendingPromptIds }) => {
      open.set(sessionId, new Set(pendingPromptIds))
      approveOpen(sessionId)
    },
    // Every status read, the one after a pick of Full access mid-reply too.
    onObserved: (sessionId) => {
      if (open.get(sessionId)?.size) {
        approveOpen(sessionId)
      }
    },
    onClosed: (sessionId) => open.delete(sessionId)
  })
}
