import * as z from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import {
  GATEWAY_SCHEMA_VERSION,
  GatewayCommandSchema,
  type GatewayCommand
} from '../../../shared/gateway/gateway-v1'
import {
  GatewayHeldEnvelopeSchema,
  type GatewayHeldEnvelope
} from '../../../shared/gateway/gateway-network-v1'
import { isGatewayCloudAdminMethod } from '../../../shared/gateway/gateway-cloud-v1'
import { isGatewayLinkAdminMethod } from '../../../shared/gateway/gateway-link-v1'
import type { GatewayCommandPrincipal } from './gateway-command-authority'
import type { GatewayNetworkHostOptions } from './gateway-network-host'
import {
  GatewayNetworkRefusal,
  gatewayGrantRefusal as refused,
  verifyGatewayVersion
} from './gateway-network-error'
import { gatewayOwnerPrincipal, issueGatewayPhoneGrant } from './gateway-phone-grant'

const AdminParams = lazyZodSchema(() =>
  z
    .object({
      schemaVersion: z.literal(GATEWAY_SCHEMA_VERSION),
      deviceId: z.string().min(1).max(512)
    })
    .strict()
)

const invalid = () =>
  new GatewayNetworkRefusal('gateway_invalid_request', 'The gateway request is invalid.')

type Actions = {
  assertServing: () => void
  now: () => number
  releaseHeld: (envelope: GatewayHeldEnvelope) => Promise<unknown>
  submit: (command: GatewayCommand, principal: GatewayCommandPrincipal) => Promise<unknown>
}

export async function gatewayOwnerAdmin(
  options: GatewayNetworkHostOptions,
  method: string,
  params: unknown,
  { assertServing, now, releaseHeld, submit }: Actions
): Promise<unknown> {
  verifyGatewayVersion(params)
  if (isGatewayCloudAdminMethod(method)) {
    assertServing()
    if (options.accountAdmin) {
      return options.accountAdmin(method, params)
    }
    throw refused()
  }
  if (isGatewayLinkAdminMethod(method)) {
    assertServing()
    if (options.linkAdmin) {
      return options.linkAdmin(method, params)
    }
    throw refused()
  }
  if (method === 'gateway.admin.release') {
    const envelope = GatewayHeldEnvelopeSchema.safeParse(params)
    if (!envelope.success) {
      throw invalid()
    }
    return releaseHeld(envelope.data)
  }
  if (method === 'gateway.admin.cancel') {
    const command = GatewayCommandSchema.safeParse(params)
    if (!command.success || command.data.type !== 'cancelPendingCommand') {
      throw invalid()
    }
    assertServing()
    const { cursor } = await options.reader.snapshot()
    const account = options.currentAccount()
    const id = gatewayOwnerPrincipal(cursor.sourceGatewayId, account)
    return submit(command.data, {
      id,
      actor: { accountId: id, deviceId: `desktop:${cursor.sourceGatewayId}` },
      channel: 'desktop',
      publishReceipt: true,
      isCurrentOwner: () => options.isServing() && options.currentAccount() === account
    })
  }
  const parsed = AdminParams.safeParse(params)
  if (!parsed.success) {
    throw invalid()
  }
  const { deviceId } = parsed.data
  const snapshot = await options.reader.snapshot()
  assertServing()
  if (method === 'gateway.admin.revoke') {
    return { revoked: options.registry.setGatewayGrant(deviceId, undefined) }
  }
  if (method !== 'gateway.admin.grant') {
    throw refused()
  }
  const grant = issueGatewayPhoneGrant(
    options.registry,
    deviceId,
    options.keypair.publicKeyB64,
    snapshot.cursor,
    gatewayOwnerPrincipal(snapshot.cursor.sourceGatewayId, options.currentAccount()),
    now()
  )
  if (!grant) {
    throw refused()
  }
  return grant
}
