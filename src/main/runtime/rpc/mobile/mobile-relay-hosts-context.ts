import type { RelayPhoneReader } from '../../mobile-desktop-relay/mobile-relay-host-rows-announcer'
import type {
  MobileRelayHostsListResult,
  MobileRelayHostWorktreesResult
} from '../../../../shared/remote-runtime/relay/mobile-relay-hosts-contract'

export type MobileRelayHostsContext = {
  list(reader?: RelayPhoneReader): MobileRelayHostsListResult | Promise<MobileRelayHostsListResult>
  worktrees(
    hostId: string,
    reader?: RelayPhoneReader,
    options?: { coarseActivity: true }
  ): Promise<MobileRelayHostWorktreesResult>
  releaseRowHolds?(connectionId: string): void
}
