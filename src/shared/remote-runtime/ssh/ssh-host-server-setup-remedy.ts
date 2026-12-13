/** What the user can do when managed-server setup stops on a deferral code. */
export type SshHostServerSetupRemedy =
  | 'retry'
  | 'free-host-space'
  | 'stop-unmanaged-runtime'
  | 'see-details'

// A later connect clears these by itself: another run held the host, or the host didn't answer a probe.
const RETRYABLE_SETUP_CODES: ReadonlySet<string> = new Set([
  'knotportd_activation_fence_busy',
  'knotportd_candidate_preflight_unanswered',
  'knotportd_update_terminal_census_unavailable'
])

export function sshHostServerSetupRemedy(code: string | undefined): SshHostServerSetupRemedy {
  // No code: a thrown setup error, or a host that predates published codes.
  if (code === undefined || RETRYABLE_SETUP_CODES.has(code)) {
    return 'retry'
  }
  switch (code) {
    case 'knotportd_snapshot_space_insufficient':
      return 'free-host-space'
    case 'knotportd_initial_runtime_live':
      return 'stop-unmanaged-runtime'
    default:
      return 'see-details'
  }
}
