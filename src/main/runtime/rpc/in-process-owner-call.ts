import { randomUUID } from 'node:crypto'
import { isDurableMutation } from '../../../shared/orchestration/orchestration-rpc-contract'
import type { KnotportRuntimeService } from '../knotport-runtime'
import type { RpcCallerIdentity } from './callers/rpc-caller-identity'
import type { RpcDispatcher } from './dispatcher'

/** A refusal the called method answered, with its code; `cause` is what the handler threw. */
export class OwnerCallError extends Error {
  constructor(
    readonly code: string,
    message: string,
    options?: ErrorOptions
  ) {
    super(message, options)
    this.name = 'OwnerCallError'
  }
}

export type OwnerCall = (
  method: string,
  params: unknown,
  caller: Extract<RpcCallerIdentity, { kind: 'approved-write' | 'mcp-hub' }>,
  signal?: AbortSignal
) => Promise<unknown>

/**
 * Runs this host's own methods in process with the owner's reach, for work the owner allowed rather
 * than an agent's command. The methods load on first use: they reach nearly the whole host.
 */
export function inProcessOwnerCall(runtime: KnotportRuntimeService): OwnerCall {
  let loading: Promise<RpcDispatcher> | null = null
  const load = async (): Promise<RpcDispatcher> => {
    const [{ RpcDispatcher }, { DEFAULT_RPC_DISPATCH_CONFIG }] = await Promise.all([
      import('./dispatcher.js'),
      import('./methods/eager-rpc-method-registry.js')
    ])
    return new RpcDispatcher({ runtime, ...DEFAULT_RPC_DISPATCH_CONFIG })
  }
  return async (method, params, caller, signal) => {
    loading ??= load().catch((error: unknown) => {
      loading = null
      throw error
    })
    const dispatcher = await loading
    let thrown: unknown
    const response = await dispatcher.dispatch(
      {
        id: randomUUID(),
        authToken: 'in-process',
        method,
        params,
        // Such a method sends nothing without a request id to keep its receipt under.
        ...(isDurableMutation(method, params) ? { orchestrationRequestId: randomUUID() } : {})
      },
      {
        caller,
        ...(signal ? { signal } : {}),
        onHandlerError: (error) => {
          thrown = error
        }
      }
    )
    if (!response.ok) {
      throw new OwnerCallError(
        response.error.code,
        response.error.message,
        thrown === undefined ? undefined : { cause: thrown }
      )
    }
    return response.result
  }
}
