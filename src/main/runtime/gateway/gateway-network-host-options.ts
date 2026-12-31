import type { GatewaySnapshot } from '../../../shared/gateway/gateway-v1'
import type {
  GatewayHeldEnvelope,
  GatewayProbe,
  GatewayThreadRequest
} from '../../../shared/gateway/gateway-network-v1'
import type { E2EEKeypair } from '../rpc/server/pairing/e2ee-keypair'
import type { GatewayCommandAuthority } from './gateway-command-authority'
import type { GatewayShadowReader } from './gateway-shadow'
import type { GatewayThreadQuery } from './gateway-thread-list'
import type { GatewayPhoneRegistry } from './gateway-phone-grant'

export type GatewayNetworkHostOptions = {
  keypair: E2EEKeypair
  registry: GatewayPhoneRegistry
  reader: GatewayShadowReader
  authority: GatewayCommandAuthority
  currentAccount: () => string | null
  gatewayKind?: () => 'mac' | 'cloud' | undefined
  forwardingGatewayId?: () => string | undefined
  directEndpoints?: () => string[] | undefined
  linkEndpoint?: () => string | undefined
  cloudGateways?: () => Pick<GatewayProbe, 'cloudGateway' | 'formerGateways'>
  relayAvailable?: () => boolean
  settleGateway?: (
    gatewayId: string,
    choice: 'remove' | 'keep',
    admit: () => boolean
  ) => Promise<unknown>
  linkAdmin?: (method: string, params: unknown) => Promise<unknown>
  displayName: () => string
  isServing: () => boolean
  selectSnapshot?: (snapshot: GatewaySnapshot) => GatewaySnapshot
  accountAdmin?: (method: string, params: unknown) => Promise<unknown>
  forward?: (envelope: GatewayHeldEnvelope, admit: () => boolean) => Promise<unknown>
  thread?: (
    query: Omit<GatewayThreadRequest, 'schemaVersion'>,
    isCurrentOwner: () => boolean
  ) => Promise<unknown>
  threads?: (snapshot: GatewaySnapshot, query: GatewayThreadQuery) => unknown
  now?: () => number
}
