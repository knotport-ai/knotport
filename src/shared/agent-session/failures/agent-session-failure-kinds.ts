// Write typed facts with legacy text/reason sentences that released clients print directly. Set provider detail only at composition; later strings cannot prove authorship.

/** One per situation with its own honest next step; a new one needs copy before it compiles. */
export const AGENT_SESSION_FAILURE_KINDS = [
  /** Only an observed exit: the provider stopped while starting. */
  'providerStartFailed',
  'savedConversationMissing',
  'claudeBackgroundSessionOwned',
  /** A start that did not land, with no one to blame: Knotport's fault, a failed spawn, a close. */
  'startFailed',
  'notSignedIn',
  /** The agent's CLI is not installed where the chat runs: its spawn found no such file. */
  'cliMissing',
  'historyTooLarge',
  'managedAccountEnvOverride',
  'accountSwitchInProgress',
  'managedAccountUnsupported',
  'launchFolderMissing',
  'historyInOtherAccount',
  'claudeAccountFolderMissing',
  'claudeAccountSetupFailed',
  /** Codex's System Default ~/.codex was missing when a shared server would start in it. */
  'codexSystemHomeMissing',
  'agentCommandNotRunnable',
  'runtimeNotInstalled',
  /** AGY lists its available permission modes and omits Auto on this host or account. */
  'autoPermissionUnavailable',
  /** The agent refuses Full access while it runs as root. */
  'fullAccessAsRoot',
  /** A bot's tools would run without its limits: Knotport's plugin for the agent is off. */
  'botToolsNeedStatusHooks',
  /** A bot's tools would run without its limits: the agent's shared process kept an older plugin. */
  'botToolsGatewayOutdated',
  /** Knotport's own launch preparation on the host failed before any agent process was spawned. */
  'launchPreparationFailed',
  'workspaceSandboxUnavailable',
  'conversationOpenInTerminal',
  'conversationOpenElsewhere',
  'providerExited',
  'restartFailed',
  'providerRejected',
  /** The provider can't be reached for now; on a start, the network kept its sign-in from refreshing. */
  'providerUnavailable',
  'providerSafetyStopped',
  'providerResponseFailed',
  'contextFull',
  'pluginInputRequired',
  'modelUnavailable',
  /** The agent had no model when the message reached it; why (selection, sign-in) is unknown. */
  'modelNotSelected',
  'claudeEffortInvalid',
  'attachmentInvalid',
  'attachmentUnreadable',
  'emptyMessage',
  /** One of the agent's own commands that its chats do not run, sent as a whole message. */
  'commandUnavailable',
  'queueFull',
  'writeFailed',
  'cancelled',
  'chatClosed',
  'hostRestarted',
  'brokerReconnect',
  'notDelivered',
  'unconfirmed',
  /** A conversation command the chat's state refused when its turn to run came. */
  'commandRefused',
  'compactionFailed',
  'compactionUnconfirmed',
  'cancelUnconfirmed',
  /** A Stop naming no turn reached the agent, which ended nothing while the chat read working. */
  'stopRefused',
  /** A Stop Knotport could not save: only a refusal says it. */
  'stopFailed',
  /** A background-task Stop the agent answered with the task still running. */
  'backgroundTaskNotStopped',
  'answerUnconfirmed',
  'hostFault',
  /** Knotport stopped an agent whose start never finished. */
  'hostStopped',
  /** The provider is retrying a request its API refused; not a failure yet. */
  'providerRetrying',
  /** The account hit one of the agent's usage limits, which ended the turn until it resets. */
  'usageLimitReached',
  /** A child a Stop could not prove gone: its exit is unverifiable. Kept for rows hosts wrote. */
  'previousExitUnverifiable',
  /** The agent could not reopen the chat's saved session, so a fresh one without its memory continues it. */
  'sessionNotRestored',
  'sessionRestoredWithHistory',
  'sessionBackendChanged'
] as const
export type AgentSessionFailureKind = (typeof AGENT_SESSION_FAILURE_KINDS)[number]

export function isAgentSessionFailureKind(value: unknown): value is AgentSessionFailureKind {
  return typeof value === 'string' && AGENT_SESSION_FAILURE_KINDS.some((kind) => kind === value)
}

/** Kinds only a status row reports: none is ever why a message was not sent. */
const STATUS_ROW_ONLY_FAILURE_KINDS = [
  'providerSafetyStopped',
  'providerResponseFailed',
  'compactionFailed',
  'compactionUnconfirmed',
  'cancelUnconfirmed',
  'stopRefused',
  'stopFailed',
  'backgroundTaskNotStopped',
  'answerUnconfirmed',
  'providerRetrying',
  'usageLimitReached',
  'previousExitUnverifiable',
  'sessionNotRestored',
  'sessionRestoredWithHistory',
  'sessionBackendChanged'
] as const satisfies readonly AgentSessionFailureKind[]

/** Why a message was not sent. A new failure kind is one of these until listed above. */
export type SubmissionRejectionKind = Exclude<
  AgentSessionFailureKind,
  (typeof STATUS_ROW_ONLY_FAILURE_KINDS)[number]
>

export function isSubmissionRejectionKind(value: unknown): value is SubmissionRejectionKind {
  return (
    isAgentSessionFailureKind(value) &&
    !STATUS_ROW_ONLY_FAILURE_KINDS.some((statusOnly) => statusOnly === value)
  )
}
