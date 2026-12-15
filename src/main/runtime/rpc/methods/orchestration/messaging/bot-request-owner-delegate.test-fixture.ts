import { expect, vi } from 'vitest'
import { DEFAULT_CHIEF_OF_STAFF_CONFIG } from '../../../../../../shared/bots/chief-of-staff-policy'
import {
  createRuntimeChiefOfStaffService,
  closeChiefOfStaffStoresForTests
} from '../../../../../bots/chief-of-staff/chief-of-staff-runtime'
import {
  needsOrchestrationCallerResolution,
  resolveOrchestrationSessionCaller
} from '../../../orchestration/callers/orchestration-session-caller'
import { buildCosTrustContext, resolveCosBotId } from '../../chief-of-staff-caller'
import type { RpcContext } from '../../../core'
import {
  caller,
  DOCS_CHAT,
  RANGER_CHAT,
  startBotSession,
  type setupBotMail
} from './bot-recipient.test-fixture'

// The CLI uses cos.delegate without an orchestration envelope. Only the verified
// broker principal identifies the invoking session. Never inject a caller in this fixture.
export async function delegateReview(
  mail: ReturnType<typeof setupBotMail>,
  input: RpcContext,
  token: string
) {
  const { runtime } = mail
  Object.assign(mail.bots[0]!, {
    chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG,
    chatSessionId: RANGER_CHAT
  })
  vi.mocked(runtime.getExternalConversationSeam).mockReturnValue(null)
  vi.spyOn(runtime, 'listFolderWorkspaces').mockReturnValue([])
  vi.spyOn(runtime.bots, 'assertEnabled').mockImplementation(() => {})
  const params = {
    toBot: 'bot:Docs',
    subject: 'Review this worktree',
    body: 'Read the project changes',
    chat: 'new',
    type: 'handoff' as const,
    callerSessionId: input.agentPrincipal!.sessionId
  }
  const request = {
    id: 'delegate',
    method: 'cos.delegate',
    params,
    authToken: token,
    agentCapabilityToken: token
  }
  const resolved = needsOrchestrationCallerResolution(request, undefined, input)
    ? await resolveOrchestrationSessionCaller(runtime, request, input, undefined)
    : undefined
  const ctx = { ...input, orchestrationCaller: resolved?.caller }
  startBotSession.mockResolvedValueOnce(DOCS_CHAT)
  try {
    const service = createRuntimeChiefOfStaffService(runtime, ctx)
    await service.delegate({
      ...params,
      botId: resolveCosBotId(params, ctx),
      trustContext: buildCosTrustContext(ctx, params.callerSessionId)
    })
    const row = mail.db.getUnreadMessages(caller(DOCS_CHAT).address)[0]!
    const message = mail.db.getMessageById(row.id)!
    expect(message.from_handle).toBe(caller(params.callerSessionId).address)
    return message
  } finally {
    closeChiefOfStaffStoresForTests()
  }
}
