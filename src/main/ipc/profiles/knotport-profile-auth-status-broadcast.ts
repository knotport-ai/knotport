import { BrowserWindow } from 'electron'
import {
  KNOTPORT_PROFILE_AUTH_STATUS_CHANGED_CHANNEL,
  KNOTPORT_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL,
  type KnotportCloudSignInProgress
} from '../../../shared/knotport-profiles/knotport-profiles'
import {
  getActiveManagedAuthGate,
  getActiveTeamCapabilities
} from '../../knotport-profiles/cloud-auth/active-team-capabilities'
import { watchTeamPolicy } from '../../knotport-profiles/cloud-auth/team-policy-watch'

function broadcast(channel: string, ...args: unknown[]): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed()) {
      continue
    }
    try {
      window.webContents.send(channel, ...args)
    } catch {
      // A renderer can disappear between isDestroyed() and send().
    }
  }
}

export function broadcastKnotportProfileAuthStatusChanged(): void {
  broadcast(KNOTPORT_PROFILE_AUTH_STATUS_CHANGED_CHANNEL)
}

export function broadcastTeamPolicyChanges(): void {
  const snapshot = (): string => {
    const team = getActiveTeamCapabilities()
    const gate = getActiveManagedAuthGate()
    return JSON.stringify([team?.teamPolicy, team?.flags, gate?.blocked, gate?.reason])
  }
  let previous = snapshot()
  watchTeamPolicy(() => {
    const next = snapshot()
    if (next !== previous) {
      previous = next
      broadcastKnotportProfileAuthStatusChanged()
    }
  })
}

export function broadcastKnotportProfileSignInProgressChanged(
  progress: KnotportCloudSignInProgress | null
): void {
  broadcast(KNOTPORT_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL, progress)
}
