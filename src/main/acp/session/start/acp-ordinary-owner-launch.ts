import { chatAsksNoApprovals } from '../../../../shared/agent-launch/permissions/agent-chat-permission-support'
import type { AgentChatPermissionChoice } from '../../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { providerRelayPlacedRunOf } from '../../../provider-relay/provider-relay-placed-records'
import { providerRelayRunGate } from '../../../provider-relay/provider-relay-run-liveness'
import { refuseFrontOutsideRelay } from '../../../provider-relay/provider-relay-front-pins'
import { KeptProviderRelayUnreachableError } from '../../../provider-relay/provider-relay-kept-rebind'
import {
  ordinaryOwnerProcessDecision,
  type ProviderProcessCustody
} from '../../../security/ordinary-owner-execution'
import type { AcpStructuredLaunch } from '../../launch/acp-structured-launch-resolution'

export function decideAcpOwnerLaunch(
  launch: AcpStructuredLaunch,
  permission: AgentChatPermissionChoice | undefined,
  platform: NodeJS.Platform = process.platform
) {
  const { spec, sandbox } = launch
  const nativeToolSettings =
    chatAsksNoApprovals(spec.agent) && (permission === undefined || permission === 'own')
  const explicitPolicy =
    permission !== undefined &&
    permission !== 'own' &&
    launch.fullAccess === (permission === 'full-access') &&
    (spec.permissionModeConfig
      ? spec.permissionModeConfig.values[permission] !== undefined
      : permission === 'ask' || permission === 'full-access')
  const custody: ProviderProcessCustody =
    launch.kept === 'only'
      ? 'kept-only'
      : spec.sharedServer
        ? 'shared-server'
        : spec.sharedToolProcess
          ? 'shared-tools'
          : 'exclusive'
  const canRepresent =
    (explicitPolicy || nativeToolSettings) &&
    !launch.toolFree &&
    !launch.confinedPolicy &&
    !(launch.preparedAccount && 'foreign' in launch.preparedAccount) &&
    sandbox?.ordinaryOwnerLaunch?.launchPermissionMode === permission
  return ordinaryOwnerProcessDecision(sandbox, platform, custody, canRepresent)
}

export async function proveAcpOrdinarySpawnIsPrivate(sessionId: string): Promise<void> {
  if (
    providerRelayPlacedRunOf(sessionId) &&
    (await providerRelayRunGate(sessionId, 'unknown')) !== 'gone'
  ) {
    throw new KeptProviderRelayUnreachableError(sessionId, 'unrouted')
  }
  refuseFrontOutsideRelay(sessionId)
}
