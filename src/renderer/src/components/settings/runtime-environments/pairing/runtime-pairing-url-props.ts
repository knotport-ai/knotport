import type { RuntimeAccessGrant } from '../../../../../../shared/remote-runtime/host-catalog/runtime-access-grants'

export type RuntimePairingUrlGeneratorProps = {
  framed?: boolean
  showHeader?: boolean
  showGeneratorForm?: boolean
  runtimeAccessGrants: RuntimeAccessGrant[] | null
  loadRuntimeAccessGrants: () => Promise<void>
  onAccessGrantRevoked: (deviceId: string) => void
}
