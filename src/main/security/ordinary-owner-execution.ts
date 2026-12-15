import { AsyncLocalStorage } from 'node:async_hooks'
import {
  verifySessionCapabilityToken,
  sessionCapabilityTokens,
  type SessionCapabilityTokenPayload
} from './session-capability-token'
import { AGENT_CAPABILITY_TOKEN_ENV } from '../../shared/security/agent-capability-env'
import type { AgentSandboxLaunchOptions } from './universal-agent-sandbox-policy'
import {
  type OrdinaryOwnerLaunch,
  launches,
  ordinaryOwnerBuild,
  currentOrdinaryOwnerAuthority,
  claimedOrdinaryOwnerChild,
  ordinaryOwnerInputCurrent
} from './ordinary-owner-authority'
export {
  type OrdinaryOwnerLaunch,
  ordinaryOwnerBuild,
  currentOrdinaryOwnerAuthority,
  supportsOrdinaryOwnerPermission,
  ordinaryOwnerToolMode,
  reserveOrdinaryWorkerLaunch,
  mayUseOrdinaryWorkerLaunch,
  consumeOrdinaryWorkerLaunch,
  takeOrdinaryStructuredWorkerReservation,
  hasOrdinaryWorkerReservation,
  claimedOrdinaryOwnerChild,
  ordinaryOwnerInputCurrent,
  type OrdinaryOwnerInspection,
  ordinaryOwnerInspection,
  registerOrdinaryOwnerInspection,
  mayUseOrdinaryOwnerInspection,
  consumeOrdinaryOwnerInspection
} from './ordinary-owner-authority'

type Send = {
  messageId: string
  current: () => boolean
  expiresAt: number
  workerDispatchId?: string
  restoredQueueGithubBinding?: string
}

const pending = new Map<string, Send>()

function sendKey(sessionId: string, messageId: string): string {
  return JSON.stringify([sessionId, messageId])
}

function currentSend(sessionId: string, messageId: string): Send | undefined {
  const send = pending.get(sendKey(sessionId, messageId))
  return send &&
    send.expiresAt > Date.now() &&
    currentOrdinaryOwnerAuthority(sessionId, send.current)
    ? send
    : undefined
}

/** Admission is process-local and expires. A restored or scheduled input cannot replay it. */
export function recordOrdinaryOwnerSend(
  sessionId: string,
  messageId: string,
  current: () => boolean,
  workerDispatchId?: string,
  restoredQueueGithubBinding?: string
): void {
  if (ordinaryOwnerBuild()) {
    const send = {
      messageId,
      current,
      workerDispatchId,
      restoredQueueGithubBinding,
      expiresAt: Date.now() + 60_000
    }
    const key = sendKey(sessionId, messageId)
    pending.set(key, send)
    const expiration = setTimeout(() => {
      if (pending.get(key) === send) {
        pending.delete(key)
      }
    }, 60_000)
    expiration.unref()
  }
}

export function hasOrdinaryOwnerSend(sessionId: string, messageId: string): boolean {
  return currentSend(sessionId, messageId) !== undefined
}

export function reserveOrdinaryOwnerLaunch(
  sessionId: string,
  messageId: string | undefined,
  spawnToken: string,
  fence: number,
  eligible: boolean,
  signal?: AbortSignal,
  launchPermissionMode?: string
): void {
  const send = messageId === undefined ? undefined : currentSend(sessionId, messageId)
  if (!send) {
    return
  }
  const current = () => !signal?.aborted && currentOrdinaryOwnerAuthority(sessionId, send.current)
  if (!eligible || !current()) {
    return
  }
  launches.set(sessionId, {
    sessionId,
    messageId: send.messageId,
    spawnToken,
    fence,
    current,
    claimed: false,
    started: false,
    workerDispatchId: send.workerDispatchId,
    launchPermissionMode,
    restoredQueueGithubBinding: send.restoredQueueGithubBinding
  })
}

export function ordinaryOwnerLaunch(
  sessionId: string,
  spawnToken: string | null
): OrdinaryOwnerLaunch | undefined {
  const grant = launches.get(sessionId)
  return grant?.spawnToken === spawnToken && grant.current() ? grant : undefined
}

export function mayUseOrdinaryOwnerLaunch(
  sandbox: AgentSandboxLaunchOptions,
  platform: NodeJS.Platform
): boolean {
  const grant = sandbox.ordinaryOwnerLaunch
  return Boolean(
    grant &&
    sandbox.sessionId === grant.sessionId &&
    launches.get(grant.sessionId) === grant &&
    !grant.claimed &&
    grant.current() &&
    ordinaryOwnerBuild(platform) &&
    sandbox.actsFor === 'owner' &&
    !sandbox.tainted &&
    !sandbox.blockOwnerHostWrites &&
    !sandbox.githubBrokerReadOnly &&
    !sandbox.githubProjectUnattended &&
    (grant.workerDispatchId
      ? sandbox.githubWorkerDispatch === true && sandbox.principalKind === 'worker'
      : !sandbox.githubWorkerDispatch) &&
    sandbox.workspaceSandboxEnabled !== true &&
    (sandbox.profile === undefined || sandbox.profile === 'workspace-yolo')
  )
}

/** Which resource would actually execute tools. Backend selection alone is not a custody fact. */
export type ProviderProcessCustody = 'exclusive' | 'shared-server' | 'shared-tools' | 'kept-only'

export function ordinaryOwnerProcessDecision(
  sandbox: AgentSandboxLaunchOptions | undefined,
  platform: NodeJS.Platform,
  custody: ProviderProcessCustody,
  representsMode: boolean
) {
  if (!sandbox || !mayUseOrdinaryOwnerLaunch(sandbox, platform) || !sandbox.ordinaryOwnerLaunch) {
    return { kind: 'protected', reason: 'owner-authority-unavailable' } as const
  }
  if (custody !== 'exclusive') {
    return { kind: 'protected', reason: custody } as const
  }
  return representsMode
    ? ({ kind: 'native', grant: sandbox.ordinaryOwnerLaunch } as const)
    : ({ kind: 'protected', reason: 'native-mode-unavailable' } as const)
}

export function bindOrdinaryOwnerDelegation(
  grant: OrdinaryOwnerLaunch,
  env: Record<string, string> | undefined
): void {
  const token = env?.[AGENT_CAPABILITY_TOKEN_ENV]
  const verified = token ? verifySessionCapabilityToken(token) : null
  const principal = verified?.ok ? verified.payload : null
  if (
    principal?.sessionId === grant.sessionId &&
    principal.actsFor === 'owner' &&
    !principal.tainted
  ) {
    grant.delegationTokenId = principal.tokenId
  }
}

export function currentOrdinaryOwnerDelegation(principal: SessionCapabilityTokenPayload): boolean {
  const grant = launches.get(principal.sessionId)
  return Boolean(
    (principal.principalKind === 'bot' || principal.principalKind === 'worker') &&
    principal.actsFor === 'owner' &&
    !principal.tainted &&
    !sessionCapabilityTokens.expiredOrRevoked(principal) &&
    grant?.started &&
    grant.delegatedBy === principal.tokenId &&
    ordinaryOwnerInputCurrent(grant, grant.messageId)
  )
}

export function beginOrdinaryOwnerInput(grant: OrdinaryOwnerLaunch): void {
  pending.delete(sendKey(grant.sessionId, grant.messageId))
  grant.started = true
  grant.delegatedBy = grant.delegationTokenId
}

export function ordinaryOwnerChildNeedsReplacement(
  sessionId: string,
  fence: number,
  messageId: string
): boolean {
  const grant = claimedOrdinaryOwnerChild(sessionId, fence)
  if (!grant) {
    const opening = launches.get(sessionId)
    return (
      !(opening?.fence === fence && opening.messageId === messageId) &&
      hasOrdinaryOwnerSend(sessionId, messageId)
    )
  }
  if (!grant.current()) {
    return true
  }
  if (grant.messageId === messageId) {
    return !ordinaryOwnerInputCurrent(grant, messageId)
  }
  const send = currentSend(sessionId, messageId)
  return !send || send.workerDispatchId !== grant.workerDispatchId
}

/** Bind the retained child to this independently admitted submission under the delivery lane. */
export function bindOrdinaryOwnerInput(
  sessionId: string,
  fence: number,
  messageId: string,
  inputPermissionMode?: string | null
): boolean {
  const grant = claimedOrdinaryOwnerChild(sessionId, fence)
  if (!grant) {
    return true
  }
  if (ordinaryOwnerChildNeedsReplacement(sessionId, fence, messageId)) {
    return false
  }
  if (grant.messageId !== messageId) {
    const send = currentSend(sessionId, messageId)
    if (!send || send.workerDispatchId !== grant.workerDispatchId) {
      return false
    }
    grant.messageId = messageId
    grant.inputCurrent = () => currentOrdinaryOwnerAuthority(sessionId, send.current)
    grant.started = false
    delete grant.delegatedBy
    delete grant.inputPermissionMode
  }
  if (inputPermissionMode) {
    grant.inputPermissionMode = inputPermissionMode
  }
  return true
}

type OwnerControlOperation = 'compact' | 'model-selection'

type OwnerControl = {
  grant: OrdinaryOwnerLaunch
  messageId: string
  operation: OwnerControlOperation
  used: boolean
}

const controls = new AsyncLocalStorage<OwnerControl>()

/** A journal-admitted command or trusted provider preparation can write one current control. */
export async function withOrdinaryOwnerControl<T>(
  sessionId: string,
  fence: number,
  messageId: string,
  operation: OwnerControlOperation,
  execute: () => Promise<T>
): Promise<T> {
  const grant = claimedOrdinaryOwnerChild(sessionId, fence)
  if (!grant) {
    return execute()
  }
  if (!ordinaryOwnerInputCurrent(grant, messageId) || grant.started) {
    throw new Error('The local owner operation is no longer current')
  }
  const control = { grant, messageId, operation, used: false }
  try {
    return await controls.run(control, execute)
  } finally {
    control.used = true
  }
}

/** This authority never travels on the wire or survives the command. */
export function takeOrdinaryOwnerControl(
  grant: OrdinaryOwnerLaunch,
  ...allowed: OwnerControlOperation[]
): boolean {
  const control = controls.getStore()
  if (
    !control ||
    control.grant !== grant ||
    !allowed.includes(control.operation) ||
    control.used ||
    grant.started ||
    !ordinaryOwnerInputCurrent(grant, control.messageId)
  ) {
    return false
  }
  control.used = true
  if (control.operation === 'compact') {
    beginOrdinaryOwnerInput(grant)
  }
  return true
}

export function releaseOrdinaryOwnerChild(sessionId: string, fence: number): void {
  if (launches.get(sessionId)?.fence === fence) {
    launches.delete(sessionId)
  }
}
