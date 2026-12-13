import { randomUUID } from 'node:crypto'
import { remoteRuntimeOneLinkFor } from '../control/remote-runtime-one-link'
import { subscribeRemoteRuntimeTransport } from './remote-runtime-subscription-transport'
import type { PairedRuntimeConnection } from '../pairing/paired-runtime-connection'
import type { RuntimeCapability } from '../protocol/protocol-version'
import { RemoteRuntimeClientError } from '../remote-runtime-client-error'
import { sendRemoteRuntimeRequestOnSocket } from './remote-runtime-request-socket'
import type {
  RemoteRuntimeSubscriptionOptions,
  RemoteRuntimeTransportSubscription,
  RemoteRuntimeTransportSubscriptionCallbacks
} from './remote-runtime-subscription-contract'

export async function subscribeRuntimePinnedUnary<TResult>(
  connection: PairedRuntimeConnection,
  method: string,
  params: unknown,
  timeoutMs: number,
  callbacks: RemoteRuntimeTransportSubscriptionCallbacks<TResult>,
  options: Pick<
    RemoteRuntimeSubscriptionOptions,
    'signal' | 'clientCapabilities' | 'idlePassive'
  > & {
    expectedUnaryRuntimeId: string
    requiredUnaryCapability: RuntimeCapability
  }
): Promise<RemoteRuntimeTransportSubscription> {
  const refuse = () =>
    new RemoteRuntimeClientError(
      'remote_runtime_unavailable',
      'Runtime environment identity changed; refresh and try again'
    )
  const deliver = (response: Parameters<typeof callbacks.onResponse>[0]) => {
    if (response._meta?.runtimeId === options.expectedUnaryRuntimeId) {
      callbacks.onResponse(response)
    } else {
      callbacks.onError(refuse())
    }
  }
  if (remoteRuntimeOneLinkFor(connection) || options.idlePassive) {
    // Aborting a one-link unary call retires its local result, not its host work.
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw refuse()
    }
    const legacy = { ...params }
    if ('waitForCompletion' in legacy) {
      Reflect.deleteProperty(legacy, 'waitForCompletion')
    }
    return await subscribeRemoteRuntimeTransport(
      connection,
      method,
      legacy,
      timeoutMs,
      {
        ...callbacks,
        onResponse: deliver
      },
      options
    )
  }
  const controller = new AbortController()
  const signal = options.signal
    ? AbortSignal.any([controller.signal, options.signal])
    : controller.signal
  void sendRemoteRuntimeRequestOnSocket<TResult>(
    connection,
    method,
    params,
    timeoutMs,
    undefined,
    (status) => {
      if (!status.ok || status.result.runtimeId !== options.expectedUnaryRuntimeId) {
        throw refuse()
      }
      if (!status.result.capabilities?.includes(options.requiredUnaryCapability)) {
        throw new RemoteRuntimeClientError(
          'remote_runtime_unavailable',
          'Runtime capability changed; refresh and try again'
        )
      }
    },
    signal,
    options.clientCapabilities
  ).then(
    (response) => {
      if (signal.aborted) {
        return
      }
      deliver(response)
      callbacks.onClose?.()
    },
    (error: unknown) => {
      if (signal.aborted) {
        return
      }
      callbacks.onError(
        error instanceof RemoteRuntimeClientError
          ? error
          : new RemoteRuntimeClientError(
              'remote_runtime_unavailable',
              error instanceof Error ? error.message : String(error)
            )
      )
      callbacks.onClose?.()
    }
  )
  return { requestId: randomUUID(), close: () => controller.abort(), sendBinary: () => false }
}
