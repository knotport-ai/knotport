import * as z from 'zod'
import type { WriteApprovalRequest } from '../../../../src/shared/context-adapters/types'
import { salvagingArray } from '../../../../src/shared/validation/zod-salvage'
import { readHostMethodReply } from '../../host-screen/sidebar-feed/host-sidebar-feed-operations'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { bindDeferredRpcOperation, defineRpcOperation } from '../../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../../transport/rpc/rpc-operation-result-reader'

const Fields = z.record(z.string(), z.unknown())

// What the row and its page draw; the host keeps the rest.
const PhoneWriteApproval = z.looseObject({
  id: z.string(),
  summary: z.string(),
  createdAt: z.number(),
  payload: Fields,
  requesterLabel: z.string().optional(),
  accountId: z.string().optional(),
  needsYouBotId: z.string().optional(),
  replay: z.object({ method: z.string(), params: Fields }).optional()
})

export type PhoneWriteApproval = Pick<
  WriteApprovalRequest,
  | 'id'
  | 'summary'
  | 'createdAt'
  | 'payload'
  | 'requesterLabel'
  | 'accountId'
  | 'needsYouBotId'
  | 'replay'
>

const pendingRead = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'contextAdapters.listPendingApprovals.or-skip',
    method: 'contextAdapters.listPendingApprovals',
    acceptance: 'success-result-or-skip',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant(
      'write-approvals',
      z.looseObject({ approvals: salvagingArray(PhoneWriteApproval) })
    )
  })
)

const Answered = z.looseObject({ status: z.string(), error: z.string().optional() })

const approve = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'contextAdapters.approveWriteRequest',
    method: 'contextAdapters.approveWriteRequest',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('write-approved', Answered)
  })
)

const reject = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'contextAdapters.rejectWriteRequest',
    method: 'contextAdapters.rejectWriteRequest',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('write-rejected', Answered)
  })
)

/** A host's writes waiting on the owner; null when the read fails or an older host refuses it. */
export async function readPhoneWriteApprovals(
  client: RpcClient
): Promise<readonly PhoneWriteApproval[] | null> {
  const reply = await pendingRead.request(client, {}).catch(() => null)
  const read = reply && readHostMethodReply(reply, pendingRead.interpret)
  return read?.kind === 'answered' ? read.value.approvals : null
}

/** The host's answer once the write has run or been declined; null when it could not be reached. */
export async function answerPhoneWriteApproval(
  client: RpcClient,
  request: Pick<PhoneWriteApproval, 'id' | 'createdAt'>,
  approved: boolean
): Promise<{ status: string; error?: string } | null> {
  const operation = approved ? approve : reject
  try {
    return operation.interpret(
      await operation.request(
        client,
        { requestId: request.id, version: request.createdAt },
        { failWhenDisconnected: true }
      )
    )
  } catch {
    return null
  }
}
