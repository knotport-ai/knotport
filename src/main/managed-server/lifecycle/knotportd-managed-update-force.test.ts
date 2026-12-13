import { describe, expect, it } from 'vitest'
import type { KnotportdTerminalCensus } from '../../../shared/remote-runtime/knotportd-lifecycle/knotportd-terminal-census'
import { emptyKnotportdActivationRecord } from '../activation/knotportd-activation-record'
import { CURRENT_KNOTPORTD_DAEMON_PROTOCOL } from '../activation/knotportd-daemon-protocol-crossing'
import { planKnotportdUpdate } from '../activation/knotportd-update-plan'
import { managedKnotportdUpdateForce } from './knotportd-managed-update-decision'

// What a released knotportd answers when its daemon never started: no session or in-process count.
const OLDER_SERVER_UNCOUNTED: KnotportdTerminalCensus = {
  liveSessions: null,
  startedSinceActivation: null,
  daemonProtocolVersion: null,
  answered: true
}

function planWith(force: ReturnType<typeof managedKnotportdUpdateForce>) {
  return planKnotportdUpdate({
    record: { ...emptyKnotportdActivationRecord(), active: 'v1' },
    candidateVersion: 'v2',
    census: OLDER_SERVER_UNCOUNTED,
    candidateDaemonProtocol: CURRENT_KNOTPORTD_DAEMON_PROTOCOL,
    // The candidate proved no daemon alive: the only terminals left run inside knotportd.
    hostDaemonProtocols: [],
    force
  })
}

describe('managedKnotportdUpdateForce', () => {
  it('keeps a bare force (CLI --force) deferring over an uncounted census', () => {
    const force = managedKnotportdUpdateForce({ force: true })
    expect(force).toBe('live-terminals')
    expect(planWith(force)).toMatchObject({ action: 'defer', forceable: true })
  })

  it('lets a confirmed force (CLI --force --yes) pass once no daemon is alive', () => {
    const force = managedKnotportdUpdateForce({ force: true, endInProcessTerminals: true })
    expect(force).toBe(true)
    expect(planWith(force)).toMatchObject({ action: 'proceed', preservesLiveDaemon: false })
  })

  it('ignores the confirmation without force', () => {
    expect(managedKnotportdUpdateForce({ force: false, endInProcessTerminals: true })).toBe(false)
    expect(managedKnotportdUpdateForce({ endInProcessTerminals: true })).toBeUndefined()
  })

  it('keeps the desktop Update anyway levels', () => {
    expect(
      managedKnotportdUpdateForce({
        force: true,
        pastLiveTerminals: { incumbentVersion: 'v1', uncounted: true }
      })
    ).toBe(true)
    expect(managedKnotportdUpdateForce({ pastLiveTerminals: { incumbentVersion: 'v1' } })).toBe(
      'live-terminals'
    )
  })
})
