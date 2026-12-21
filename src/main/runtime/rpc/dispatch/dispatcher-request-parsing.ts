import { BOT_ATTACHMENT_READ_CHUNK } from '../../../../shared/rpc-contract/bot-attachment-download'
import { getCompiledSchema } from '../../../schema-validation/zod-schema-compilation'
import {
  formatZodError,
  type RpcAnyMethodDeclaration,
  type RpcEnvelopeMeta,
  type RpcRequest,
  type RpcResponse
} from '../core'
import { invalidArgumentResponse } from '../responses/dispatcher-error-response'

export function parseRpcRequestParams(
  request: RpcRequest,
  method: RpcAnyMethodDeclaration,
  meta: RpcEnvelopeMeta
): { value: unknown; error?: undefined } | { value?: undefined; error: RpcResponse } {
  if (method.params === null) {
    return { value: undefined }
  }
  const result = getCompiledSchema(method.params).safeParse(request.params ?? {})
  if (!result.success) {
    return {
      error: invalidArgumentResponse(
        request,
        meta,
        request.method === BOT_ATTACHMENT_READ_CHUNK
          ? 'Use the attachment record IDs and a nonnegative byte offset.'
          : formatZodError(result.error)
      )
    }
  }
  return { value: result.data }
}
