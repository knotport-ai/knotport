import type { AgentStatusIpcPayload } from '../../../shared/agent-status/contracts/agent-status-ipc-payload'
import type { BrowserWindow } from 'electron'
import type { ReleaseChannel } from '../../../shared/updater/release-channel'
import type { AutomaticUpdateMode } from '../../../shared/updater/automatic-update-mode'
import type { TeamUpdatePolicy } from '../releases/updater-release-policy'
import type { TeamRestartOptions } from './updater-required-restart'
import type { PreQuitCleanupFailureMode, UpdateInstallMode } from './updater-state'

export type UpdaterSetupOptions = {
  getMainWindow?: () => BrowserWindow | null
  getLastUpdateCheckAt?: () => number | null
  onBeforeQuit?: () => void | Promise<void>
  setLastUpdateCheckAt?: (timestamp: number) => void
  getPendingUpdateNudgeId?: () => string | null
  getDismissedUpdateNudgeId?: () => string | null
  setPendingUpdateNudgeId?: (id: string | null) => void
  setDismissedUpdateNudgeId?: (id: string | null) => void
  getReleaseChannelOverride?: () => ReleaseChannel | null
  getTeamUpdatePolicy?: () => TeamUpdatePolicy | undefined
  onTeamUpdatePolicyChanged?: (listener: () => void) => void
  teamRestart?: TeamRestartOptions
  getAgentStatuses?: () => readonly AgentStatusIpcPayload[]
  getUpdateDelayDays?: () => number
  getAutomaticUpdateMode?: () => AutomaticUpdateMode
  getAutomaticUpdates?: () => boolean
  installMode?: UpdateInstallMode
  /** The running app is a stable release with a verified Developer ID signature. */
  signedStableBuild?: boolean
  /** A quit or restart that waited for an update was called off, so the app stays open. */
  onExitInstallAborted?: () => void
  onBeforeQuitFailure?: PreQuitCleanupFailureMode
}
