import type { KnotportRuntimeService } from '../knotport-runtime'
import type { RpcRequest, RpcResponse } from '../rpc/core'
import type { AuthenticatedMobileSocket } from '../rpc/mobile/mobile-socket-wiring'
import { errorResponse, successResponse } from '../rpc/responses/rpc-response'
import type { E2EEKeypair } from '../rpc/server/pairing/e2ee-keypair'
import { pairedAttachmentGrant, type GatewayPhoneRegistry } from './gateway-phone-grant'
import type { E2EEAuthenticatedDevice } from '../rpc/server/mobile-e2ee-authenticated-device'
import { getGatewayCommandAuthority, getGatewayShadow } from './gateway-shadow-runtime'
import { GatewayNetworkHost } from './gateway-network-host'
import { GatewayNetworkRefusal } from './gateway-network-error'

import { gatewayNetworkEnabled } from './gateway-switches'
import { gatewayOwnerSession } from './gateway-bot-chat-access'
import { gatewayAccountRuntime } from './gateway-account-runtime'
import { gatewayLinkRuntime } from './gateway-link-runtime'
import { readDirectEndpoints } from './gateway-queue-binding'
import { readGatewayThread } from './gateway-thread-reader'
import { listGatewayThreads } from './gateway-thread-list'

type Binding = {
  runtime: KnotportRuntimeService
  keypair: E2EEKeypair | null
  registry: GatewayPhoneRegistry | null
  relayAvailable?: () => boolean
}

const hosts = new WeakMap<
  KnotportRuntimeService,
  {
    keypair: E2EEKeypair
    registry: GatewayPhoneRegistry
    reader: NonNullable<ReturnType<typeof getGatewayShadow>>
    service: GatewayNetworkHost
    relayAvailableRef: { current?: () => boolean }
  }
>()

function currentGatewayAccount(runtime: KnotportRuntimeService): string | null {
  return (
    gatewayAccountRuntime(runtime)?.account() ??
    runtime.getConnectorCloud()?.signedInAccount() ??
    null
  )
}

export async function gatewayAttachmentGrant(binding: Binding, device: E2EEAuthenticatedDevice) {
  const host = gatewayNetworkFor(binding)
  const { runtime, keypair, registry } = binding
  const reader = getGatewayShadow(runtime)
  if (!reader || !keypair || !registry) {
    return () => 'forbidden' as const
  }
  const { cursor } = await reader.snapshot()
  return pairedAttachmentGrant(
    {
      registry,
      keypair,
      currentAccount: () => currentGatewayAccount(runtime),
      isServing: () => host.serving()
    },
    device,
    cursor.sourceGatewayId
  )
}

export function gatewayNetworkFor({
  runtime,
  keypair,
  registry,
  relayAvailable
}: Binding): GatewayNetworkHost {
  const reader = getGatewayShadow(runtime)
  const authority = getGatewayCommandAuthority(runtime)
  if (!gatewayNetworkEnabled() || !keypair || !registry || !reader || !authority) {
    throw new GatewayNetworkRefusal('gateway_unavailable', 'The gateway is unavailable.')
  }
  const prior = hosts.get(runtime)
  if (prior?.keypair === keypair && prior.registry === registry && prior.reader === reader) {
    if (relayAvailable) {
      prior.relayAvailableRef.current = relayAvailable
    }
    return prior.service
  }
  const relayAvailableRef: { current?: () => boolean } = { current: relayAvailable }
  const service = new GatewayNetworkHost({
    keypair,
    registry,
    reader,
    authority,
    currentAccount: () => currentGatewayAccount(runtime),
    // A served gateway is the cloud one; the desktop app is the computer, enrolled or not.
    gatewayKind: () =>
      gatewayAccountRuntime(runtime)?.kind() ??
      (gatewayLinkRuntime(runtime)?.served ? 'cloud' : 'mac'),
    directEndpoints: () => readDirectEndpoints(runtime),
    linkEndpoint: () => gatewayLinkRuntime(runtime)?.tunnelEndpoint(),
    cloudGateways: () => gatewayLinkRuntime(runtime)?.forPhones() ?? {},
    relayAvailable: () => relayAvailableRef.current?.() ?? false,
    settleGateway: async (gatewayId, choice, admit) => {
      const link = gatewayLinkRuntime(runtime)
      if (!link) {
        throw new GatewayNetworkRefusal('gateway_unavailable', 'The gateway link is unavailable.')
      }
      return link.settle(gatewayId, choice, admit)
    },
    linkAdmin: (method, params) => {
      const link = gatewayLinkRuntime(runtime)
      if (!link) {
        throw new GatewayNetworkRefusal('gateway_unavailable', 'The gateway link is unavailable.')
      }
      return link.admin(method, params)
    },
    forwardingGatewayId: () => gatewayAccountRuntime(runtime)?.forwardingGatewayId(),
    accountAdmin: (method, params) => {
      const account = gatewayAccountRuntime(runtime)
      if (!account) {
        throw new GatewayNetworkRefusal(
          'gateway_unavailable',
          'The account gateway route is unavailable.'
        )
      }
      return account.admin(method, params)
    },
    forward: (envelope, admit) => {
      const account = gatewayAccountRuntime(runtime)
      if (!account) {
        throw new GatewayNetworkRefusal(
          'gateway_unavailable',
          'The alternate gateway route is unavailable.'
        )
      }
      return account.forward(envelope, admit)
    },
    displayName: () => runtime.readMachineName(),
    thread: ({ conversationId, limit = 40, goalCardsVersion }, isCurrentOwner) =>
      readGatewayThread(runtime, conversationId, limit, isCurrentOwner, { goalCardsVersion }),
    threads: (snapshot, query) => listGatewayThreads(runtime, snapshot, query),
    selectSnapshot: (snapshot) => ({
      ...snapshot,
      records: snapshot.records.filter((record) => {
        if (record.kind !== 'attention' || record.attention.kind !== 'decision') {
          return true
        }
        const target = record.attention.target
        return target?.kind !== 'structured' || gatewayOwnerSession(runtime, target.sessionId)
      })
    }),
    isServing: () =>
      gatewayNetworkEnabled() &&
      hosts.get(runtime)?.service === service &&
      gatewayAccountRuntime(runtime)?.servingCloud() !== false &&
      getGatewayShadow(runtime) === reader
  })
  hosts.set(runtime, { keypair, registry, reader, service, relayAvailableRef })
  return service
}

export async function gatewayRpcResponse(
  request: RpcRequest,
  runtime: KnotportRuntimeService,
  run: () => Promise<unknown>
): Promise<RpcResponse> {
  const meta = { runtimeId: runtime.getRuntimeId() }
  try {
    return successResponse(request.id, meta, await run())
  } catch (error) {
    return error instanceof GatewayNetworkRefusal
      ? errorResponse(request.id, meta, error.code, error.message, error.data)
      : errorResponse(
          request.id,
          meta,
          'gateway_unavailable',
          'The gateway could not finish the request.'
        )
  }
}

export async function dispatchGatewayPhone(
  binding: Binding,
  request: RpcRequest,
  socket: AuthenticatedMobileSocket | undefined,
  signal: AbortSignal | undefined,
  reply: (response: RpcResponse) => void
): Promise<void> {
  const { runtime } = binding
  const response = await gatewayRpcResponse(request, runtime, async () => {
    if (!socket || !signal || request.executionHost !== undefined || !gatewayNetworkEnabled()) {
      throw new GatewayNetworkRefusal(
        'gateway_forbidden',
        'This connection cannot access the gateway.'
      )
    }
    const browser =
      socket.transport.transport === 'direct' && socket.transport.hasUpgradeOrigin === true
    return await gatewayNetworkFor(binding).phone(
      request.method,
      request.params,
      {
        device: socket.device,
        browser,
        signal
      },
      (frame) =>
        reply({
          ...successResponse(request.id, { runtimeId: runtime.getRuntimeId() }, frame),
          streaming: true
        })
    )
  })
  if (!signal?.aborted) {
    reply(response)
  }
}
