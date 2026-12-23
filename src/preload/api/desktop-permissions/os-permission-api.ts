import type {
  ComputerUsePermissionId,
  ComputerUsePermissionResetResult,
  ComputerUsePermissionSetupResult,
  ComputerUsePermissionStatusResult
} from '../../../shared/computer/computer-use-permissions-types'
import type {
  DeveloperPermissionId,
  DeveloperPermissionRequestResult,
  DeveloperPermissionState,
  MacosSettingsPaneId,
  LocalNetworkConnectionTestResult
} from '../../../shared/app-lifecycle/permissions/developer-permissions-types'
import type {
  ConversationNoticeTarget,
  NotificationAttentionAcknowledgement,
  NotificationDeliveryProbeResult,
  NotificationDismissResult,
  NotificationDispatchRequest,
  NotificationDispatchResult,
  NotificationPermissionStatusResult,
  NotificationSoundResult,
  StructuredNotificationRead
} from '../../../shared/notifications/notification-settings-types'
import type { TaskNotice } from '../../../shared/bots/shared-task-approval'
import type { AgentSessionExecutionLocation } from '../../../shared/agent-session/lifecycle/agent-session-record'

export type NotificationsApi = {
  supportsSoundFiles?: boolean
  getDesktopAwayState: () => Promise<boolean | undefined>
  dispatch: (args: NotificationDispatchRequest) => Promise<NotificationDispatchResult>
  acknowledgeAttention: (
    acknowledgement: NotificationAttentionAcknowledgement,
    executionHost?: NotificationDispatchRequest['executionHost']
  ) => Promise<NotificationDismissResult>
  /** `paneKeys` also retires every id main announced for those subjects. */
  dismiss: (
    ids: string[],
    paneKeys?: string[],
    reads?: StructuredNotificationRead[]
  ) => Promise<NotificationDismissResult>
  /** The remote host owning this session reports no prompt pending; retires relayed prompt alerts. */
  settleStructuredPrompts: (
    scope: AgentSessionExecutionLocation,
    sessionId: string,
    executionHost?: NotificationDispatchRequest['executionHost']
  ) => Promise<void>
  openSystemSettings: () => Promise<void>
  getPermissionStatus: () => Promise<NotificationPermissionStatusResult>
  probeDelivery: (args?: {
    force?: boolean
    observeOnly?: boolean
  }) => Promise<NotificationDeliveryProbeResult>
  playSound: (options?: { force?: boolean; volume?: number }) => Promise<NotificationSoundResult>
  /** Main showed a banner silent for a sound chosen in Settings; play it here. */
  onPlayRequested: (callback: (soundId: string, volume: number) => void) => () => void
  onConversationOpen?: (callback: (target: ConversationNoticeTarget) => void) => () => void
  /** Desktop notification click requested opening a bot task. */
  onTaskOpen?: (callback: (task: TaskNotice) => void) => () => void
}

export type MacosTccPromptsApi = {
  /** Fires once macOS has raised its Nth consent dialog naming Knotport (#9756). */
  onThreshold: (callback: (payload: { promptCount: number }) => void) => () => void
  consumePending: () => Promise<{ claimId: number; promptCount: number } | null>
  acknowledgePending: (claimId: number) => Promise<void>
  releasePending: (claimId: number) => Promise<void>
  dismiss: () => Promise<void>
}

export type DeveloperPermissionsApi = {
  getStatus: () => Promise<DeveloperPermissionState[]>
  request: (args: { id: DeveloperPermissionId }) => Promise<DeveloperPermissionRequestResult>
  openSettings: (args: { id: MacosSettingsPaneId }) => Promise<void>
  testLocalNetworkConnection: (args: {
    host: string
    port: number
  }) => Promise<LocalNetworkConnectionTestResult>
}

export type ComputerUsePermissionsApi = {
  getStatus: () => Promise<ComputerUsePermissionStatusResult>
  openSetup: (args?: { id?: ComputerUsePermissionId }) => Promise<ComputerUsePermissionSetupResult>
  reset: () => Promise<ComputerUsePermissionResetResult>
}
