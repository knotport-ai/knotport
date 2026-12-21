import {
  BOT_ATTACHMENT_READ_CHUNK,
  type PairedAttachmentGrantCheck
} from '../../../../shared/rpc-contract/bot-attachment-download'
import { CLI_AGENT_CALLER_CLIENT_CAPABILITY } from '../../../../shared/remote-runtime/cli-agent-caller-capability'
import type { KnotportRuntimeService } from '../../knotport-runtime'
import type { RpcCallerScope } from '../callers/rpc-caller-scope'
import type { AuthenticatedMobileSocket } from '../mobile/mobile-socket-wiring'
import type { DeviceRegistry } from './pairing/device-registry'
import type { E2EEKeypair } from './pairing/e2ee-keypair'

const ATTACHMENT_METHODS = new Set([
  'status.get',
  BOT_ATTACHMENT_READ_CHUNK,
  'bots.items.owner.show',
  'agentSession.history'
])

export function mobileAttachmentAdmission(
  method: string,
  socket: AuthenticatedMobileSocket | undefined,
  scope: RpcCallerScope
) {
  if (!socket || !ATTACHMENT_METHODS.has(method) || scope.kind !== 'mobile' || scope.delegated) {
    return undefined
  }
  const { device, clientCapabilities, transport } = socket
  if (
    device.scope !== 'mobile' ||
    device.deviceToken !== undefined ||
    device.botShare ||
    device.teammateView ||
    device.parentDeviceId ||
    (transport.transport === 'direct' && transport.hasUpgradeOrigin) ||
    clientCapabilities.includes(CLI_AGENT_CALLER_CLIENT_CAPABILITY)
  ) {
    return undefined
  }
  return {
    grant: async (
      runtime: KnotportRuntimeService,
      registry: DeviceRegistry | null,
      keypair: E2EEKeypair | null
    ): Promise<PairedAttachmentGrantCheck> => {
      try {
        const { gatewayAttachmentGrant } = await import('../../gateway/gateway-network-binding')
        return await gatewayAttachmentGrant({ runtime, registry, keypair }, device)
      } catch {
        return () => 'forbidden'
      }
    }
  }
}
