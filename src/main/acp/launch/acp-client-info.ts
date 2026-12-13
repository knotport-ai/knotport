import type { Implementation } from '../generated/acp-protocol.generated'
import type { AcpLaunchSpec } from './acp-launch-contract'

export const KNOTPORT_ACP_CLIENT_INFO: Implementation = { name: 'knotport', version: '1' }

/** The identity initialize sends to a spec's agent. */
export function acpClientInfo(
  spec: Pick<AcpLaunchSpec, 'clientInfo'>,
  fallback: Implementation = KNOTPORT_ACP_CLIENT_INFO
): Implementation {
  return spec.clientInfo ?? fallback
}
