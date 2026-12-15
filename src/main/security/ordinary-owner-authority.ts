import type { Bot } from '../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import {
  agentChatPermissionModes,
  chatAsksNoApprovals,
  savedChatPermissionMode
} from '../../shared/agent-launch/permissions/agent-chat-permission-support'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { isBotGroupMemberSession } from '../../shared/bots/bot-group'
import { isPackagedDesktop } from '../host/desktop-resource-directory'
import { readPackagedPreviewMetadata } from '../startup/profile-startup/packaged-preview-identity'
import { isSessionTainted } from './taint-policy'
import type { AgentSandboxLaunchOptions } from './universal-agent-sandbox-policy'

export type OrdinaryOwnerLaunch = {
  sessionId: string
  messageId: string
  spawnToken: string
  fence: number
  current: () => boolean
  inputCurrent?: () => boolean
  inputPermissionMode?: string
  launchPermissionMode?: string
  delegationTokenId?: string
  claimed: boolean
  started: boolean
  delegatedBy?: string
  workerDispatchId?: string
  restoredQueueGithubBinding?: string
}

export const launches = new Map<string, OrdinaryOwnerLaunch>()

export function isOrdinaryOwnerHome(bot: Bot): boolean {
  return (
    bot.hostId === LOCAL_EXECUTION_HOST_ID &&
    !bot.remoteBot &&
    !bot.shareViewer &&
    bot.projectGitHubIssueRepo === undefined
  )
}

export function ordinaryOwnerBuild(platform: NodeJS.Platform = process.platform): boolean {
  if (platform !== 'darwin' || !isPackagedDesktop()) {
    return false
  }
  const app = getAppEnvironment()
  const version = app.getVersion()
  const metadata = readPackagedPreviewMetadata(app.getAppPath())
  if (/^\d+\.\d+\.\d+-nightly(?:[.-][0-9A-Za-z]+)*$/.test(version)) {
    return (
      !metadata.macFixedEntry &&
      !metadata.macFixedAcceptance &&
      typeof KNOTPORT_BUILD_IDENTITY !== 'undefined' &&
      KNOTPORT_BUILD_IDENTITY === 'nightly' &&
      typeof KNOTPORT_NIGHTLY_OWNER_HARDENING !== 'undefined' &&
      !KNOTPORT_NIGHTLY_OWNER_HARDENING
    )
  }
  if (/nightly/i.test(version) || (metadata.macFixedEntry && !metadata.macFixedAcceptance)) {
    return false
  }
  return (
    ((metadata.macFixedAcceptance === 'original' ||
      metadata.macFixedAcceptance === 'preview' ||
      (typeof KNOTPORT_BUILD_IDENTITY !== 'undefined' && KNOTPORT_BUILD_IDENTITY === 'stable')) &&
      /^[0-9]+\.[0-9]+\.[0-9]+$/.test(version)) ||
    (metadata.macFixedAcceptance === 'preview' &&
      /^\d+\.\d+\.\d+-preview(?:[.-]\d+)*$/.test(version))
  )
}

export function currentOrdinaryOwnerAuthority(sessionId: string, current: () => boolean): boolean {
  try {
    return !isBotGroupMemberSession(sessionId) && !isSessionTainted(sessionId) && current()
  } catch {
    return false
  }
}

/** Early callers check for a native tool policy; the current adapter verifies its launch. */
export function supportsOrdinaryOwnerPermission(provider: string): boolean {
  return (
    agentChatPermissionModes(provider)?.modes.includes('full-access') === true ||
    chatAsksNoApprovals(provider)
  )
}

/** A missing provider picker grants no policy by itself. Only the authenticated owner route
 * can use the agent's own tool settings, and a saved manual limit still wins. */
export function ordinaryOwnerToolMode(
  provider: string,
  saved: string | undefined,
  effective: string | null | undefined
): boolean {
  const support = agentChatPermissionModes(provider)
  return support
    ? support.modes.some((mode) => mode === effective) &&
        (effective === 'ask' ||
          effective === savedChatPermissionMode(support, saved) ||
          saved === 'full-access')
    : chatAsksNoApprovals(provider) &&
        (effective == null || effective === 'own') &&
        (saved === undefined || saved === 'full-access')
}

const workerLaunches = new Map<
  string,
  {
    current: () => boolean
    markUsed: () => void
    permitsTerminalMode: (mode: 'ask' | 'full-access') => boolean
  }
>()

export function reserveOrdinaryWorkerLaunch(
  dispatchId: string,
  current: () => boolean,
  markUsed: () => void,
  permitsTerminalMode: (mode: 'ask' | 'full-access') => boolean = () => true
): void {
  workerLaunches.set(dispatchId, { current, markUsed, permitsTerminalMode })
  const expiration = setTimeout(() => workerLaunches.delete(dispatchId), 60_000)
  expiration.unref()
}

export function mayUseOrdinaryWorkerLaunch(
  sandbox: AgentSandboxLaunchOptions,
  platform: NodeJS.Platform,
  cwd?: string
): boolean {
  const dispatchId = sandbox.sessionId
  const reservation = dispatchId ? workerLaunches.get(dispatchId) : undefined
  return Boolean(
    dispatchId &&
    reservation &&
    ordinaryOwnerBuild(platform) &&
    cwd &&
    sandbox.nativeWorkerTerminal?.cwd === cwd &&
    reservation.permitsTerminalMode(sandbox.nativeWorkerTerminal.mode) &&
    sandbox.principalKind === 'worker' &&
    sandbox.githubWorkerDispatch &&
    sandbox.actsFor === 'owner' &&
    !sandbox.tainted &&
    !sandbox.blockOwnerHostWrites &&
    !sandbox.githubBrokerReadOnly &&
    !sandbox.githubProjectUnattended &&
    sandbox.workspaceSandboxEnabled !== true &&
    (sandbox.profile === undefined || sandbox.profile === 'workspace-yolo') &&
    currentOrdinaryOwnerAuthority(dispatchId, reservation.current)
  )
}

export function consumeOrdinaryWorkerLaunch(dispatchId: string | undefined): void {
  if (dispatchId) {
    workerLaunches.get(dispatchId)?.markUsed()
    workerLaunches.delete(dispatchId)
  }
}

/** Transfer a fresh Dispatch's live permission to its exact structured preamble once. */
export function takeOrdinaryStructuredWorkerReservation(
  dispatchId: string
): (() => boolean) | undefined {
  const reservation = workerLaunches.get(dispatchId)
  if (!reservation || !currentOrdinaryOwnerAuthority(dispatchId, reservation.current)) {
    return undefined
  }
  workerLaunches.delete(dispatchId)
  return () => currentOrdinaryOwnerAuthority(dispatchId, reservation.current)
}

export function hasOrdinaryWorkerReservation(dispatchId: string): boolean {
  return workerLaunches.has(dispatchId)
}

export function claimedOrdinaryOwnerChild(
  sessionId: string,
  fence: number
): OrdinaryOwnerLaunch | undefined {
  const grant = launches.get(sessionId)
  return grant?.claimed && grant.fence === fence ? grant : undefined
}

export function ordinaryOwnerInputCurrent(grant: OrdinaryOwnerLaunch, messageId: string): boolean {
  return (
    launches.get(grant.sessionId) === grant &&
    ordinaryOwnerBuild() &&
    grant.messageId === messageId &&
    grant.current() &&
    (grant.inputCurrent?.() ?? true)
  )
}

export type OrdinaryOwnerInspection = Readonly<{
  cwd: string
  current: () => boolean
}>

const inspections = new WeakSet<OrdinaryOwnerInspection>()

const openedInspections = new WeakSet<OrdinaryOwnerInspection>()

/** Trusted foreground work can inspect this existing personal chat without adopting its bearer. */
export function ordinaryOwnerInspection(
  grant: OrdinaryOwnerLaunch,
  cwd: string,
  current: () => boolean
): OrdinaryOwnerInspection | undefined {
  const messageId = grant.messageId
  if (!ordinaryOwnerInputCurrent(grant, messageId) || !current()) {
    return undefined
  }
  return registerOrdinaryOwnerInspection(
    cwd,
    () => ordinaryOwnerInputCurrent(grant, messageId) && current()
  )
}

/** Called only by host admission after it verified the inspection's current authority. */
export function registerOrdinaryOwnerInspection(
  cwd: string,
  current: () => boolean
): OrdinaryOwnerInspection {
  const inspection = Object.freeze({ cwd, current })
  inspections.add(inspection)
  return inspection
}

export function mayUseOrdinaryOwnerInspection(
  options: AgentSandboxLaunchOptions,
  platform: NodeJS.Platform,
  cwd: string | undefined
): boolean {
  const inspection = options.ordinaryOwnerInspection
  return Boolean(
    inspection &&
    inspections.has(inspection) &&
    !openedInspections.has(inspection) &&
    inspection.cwd === cwd &&
    ordinaryOwnerBuild(platform) &&
    options.actsFor === 'owner' &&
    !options.tainted &&
    !options.blockOwnerHostWrites &&
    !options.sessionId &&
    !options.githubWorkerDispatch &&
    !options.githubProjectUnattended &&
    !options.githubBrokerReadOnly &&
    options.workspaceSandboxEnabled !== true &&
    (!options.profile || options.profile === 'workspace-yolo') &&
    inspection.current()
  )
}

export function consumeOrdinaryOwnerInspection(inspection: OrdinaryOwnerInspection): void {
  openedInspections.add(inspection)
}
