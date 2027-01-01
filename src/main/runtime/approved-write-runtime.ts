// Connects the connector approval queue to the host that runs approved writes, tells whoever asked
// how they ended, and tells the owner that one waits.
import { isDeepStrictEqual } from 'node:util'
import { ConnectorAct } from '../../shared/rpc-contract/connectors/connector-params'
import type { WriteApprovalRequest } from '../../shared/context-adapters/types'
import { writeApprovalNoticeId } from '../../shared/context-adapters/write-approval-notice'
import { chatPaneKey } from '../../shared/agent-session/view/chat-pane-address'
import { redactCredentialTokens } from '../../shared/security/credential-redaction'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { botOwnerNoticeText } from '../bots/bot-owner-notice-copy'
import { runtimeBotOwnerNotice } from '../bots/bot-could-not-finish'
import {
  installApprovedWriteHost,
  type ApprovedWriteHost
} from '../context-adapters/approved-write-host'
import { approvalNeedsYouBot } from '../context-adapters/write-approval-owner-view'
import { getContextAdapterRuntime } from '../context-adapters/context-adapter-runtime'
import type { KnotportRuntimeService } from './knotport-runtime'
import { runWithActiveRpcCaller } from './rpc/callers/active-call'
import type { ApprovedWriteCaller } from './rpc/callers/rpc-caller-identity'
import { hubApprovedWrites } from './mcp-hub-approved-writes'
import { inProcessOwnerCall } from './rpc/in-process-owner-call'

const isBotRequest = (request: WriteApprovalRequest): boolean =>
  request.principalType !== 'external_client'

/** The line the asking bot reads; null while the request still waits or runs. */
export function approvalOutcomeLine(request: WriteApprovalRequest): string | null {
  const summary = request.summary
  switch (request.status) {
    case 'executed':
      return `Approved and done: ${summary}`
    case 'rejected':
      return `Declined: ${summary}`
    case 'failed':
      return `Failed: ${summary} (${request.executionError ?? 'it could not be run'})`
    case 'expired':
      return `Expired without an answer: ${summary}`
    case 'pending':
    case 'approved':
      return null
  }
}

/** Only the stored, approved call may run under its proof, whoever holds the proof. */
export function assertApprovedCall(
  stored: WriteApprovalRequest | null,
  method: string,
  params: unknown,
  proof: ApprovedWriteCaller
): void {
  if (
    stored?.status !== 'approved' ||
    stored.digest !== proof.digest ||
    stored.botId !== proof.principalKey ||
    stored.replay?.method !== method ||
    !isDeepStrictEqual(stored.replay.params, params)
  ) {
    throw new Error("This isn't the call the owner approved.")
  }
}

async function tellAskingBot(
  runtime: KnotportRuntimeService,
  request: WriteApprovalRequest
): Promise<void> {
  const line = approvalOutcomeLine(request)
  if (!line || !isBotRequest(request) || !request.originSessionId) {
    return
  }
  const { tellBotCardAnswer } = await import('./rpc/methods/bots-offer-answer.js')
  await tellBotCardAnswer(
    runtime,
    request.botId,
    request.originSessionId,
    redactCredentialTokens(line)
  )
}

function tellOwner(runtime: KnotportRuntimeService, request: WriteApprovalRequest): void {
  const bot = approvalNeedsYouBot(request, runtime.bots.list())
  runtimeBotOwnerNotice(runtime).notify({
    id: writeApprovalNoticeId(request.id),
    title: botOwnerNoticeText('writeAsked', { asker: request.requesterLabel ?? 'An agent' }),
    body: redactCredentialTokens(request.summary),
    // A phone's tap opens the bot whose Needs you lists the request.
    ...(bot ? { worktreeId: folderWorkspaceKey(bot.folderWorkspaceId) } : {}),
    ...(bot?.chatSessionId ? { paneKey: chatPaneKey(bot.chatSessionId) } : {}),
    attention: { category: 'approvals', deadlineAt: request.expiresAt }
  })
}

export function createApprovedWriteHost(runtime: KnotportRuntimeService): ApprovedWriteHost {
  const call = inProcessOwnerCall(runtime)
  const storedRequest = (id: string) => getContextAdapterRuntime().indexDb.getApprovalRequest(id)
  const changed = (request: WriteApprovalRequest): void =>
    runtime.notifyWriteApprovalsChanged(isBotRequest(request) ? [request.botId] : [])
  return {
    callAsOwner: async (method, params, proof) => {
      assertApprovedCall(storedRequest(proof.requestId), method, params, proof)
      return call(method, params, proof)
    },
    actAsAskingBot: async (params, proof) => {
      assertApprovedCall(storedRequest(proof.requestId), 'connector.act', params, proof)
      const { actAsBot } = await import('./rpc/methods/connector-act.js')
      const action = ConnectorAct.parse(params)
      return runWithActiveRpcCaller(proof, () => actAsBot(action, { runtime, caller: proof }))
    },
    replayers: hubApprovedWrites(runtime, (request) =>
      assertApprovedCall(
        storedRequest(request.id),
        request.replay?.method ?? '',
        request.replay?.params,
        {
          kind: 'approved-write',
          requestId: request.id,
          digest: request.digest ?? '',
          principalKey: request.botId
        }
      )
    ),
    hasBot: (botId) => runtime.bots.list().some((bot) => bot.id === botId),
    asked: (request) => {
      changed(request)
      try {
        tellOwner(runtime, request)
      } catch (error) {
        // The request waits in Needs you either way.
        console.warn('[context] could not announce a write waiting for approval', error)
      }
    },
    settled: (request) => {
      changed(request)
      // Whichever device answered it, an alert for it that still waits here has nothing to ask.
      runtime.attention?.settle(({ id }) => id === writeApprovalNoticeId(request.id))
      void tellAskingBot(runtime, request).catch((error: unknown) => {
        console.warn('[context] could not tell a bot how its request ended', error)
      })
    }
  }
}

export function installRuntimeApprovedWrites(runtime: KnotportRuntimeService): void {
  installApprovedWriteHost(createApprovedWriteHost(runtime))
}
