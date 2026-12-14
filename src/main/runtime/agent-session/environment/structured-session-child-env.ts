/** Name children by stable Knotport session id; provider ids rotate on clear. Reject cross-host claims; retain worker handles for non-orchestration surfaces.
 * Pin the CLI by absolute launcher and user-data path because login shells can reorder PATH; older CLIs refuse the structured marker.
 * Reuse the PTY CLI-path rule: Linux installs as knotport-ide (upstream #7904). Never fall back to bare or inherited launchers.
 * Empty remote selectors to mask the parent env; explicit flags still work, and login profiles can re-export selectors.
 * Omit pane identity: hooks and mobile status assume a live PTY leaf. Resolve worker identity at every spawn, including recovery and clear. */

import {
  getAppEnvironment,
  hasAppEnvironment
} from '../../../../shared/app-lifecycle/app-environment'
import {
  AGENT_BROKER_SESSION_ENV,
  BOT_TOOLS_TOKEN_ENV,
  CALLER_IDENTITY_ENV,
  KNOTPORT_AGENT_SESSION_ID_ENV,
  KNOTPORT_AGENT_SESSION_SPAWN_TOKEN_ENV
} from '../../../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import {
  AGENT_CAPABILITY_TOKEN_ENV,
  AGENT_RPC_ENDPOINT_ENV
} from '../../../../shared/security/agent-capability-env'
import { botToolRelay } from '../../../bots/tool-relay/bot-tool-relay'
import type { AgentSandboxLaunchOptions } from '../../../security/universal-agent-sandbox'
import { botOwnerGithubLaunch } from '../../../security/github-bot-owner-turn'
import { issueSessionCapabilityToken } from '../../../security/session-capability-token'
import { getActiveAgentBrokerEndpoint } from '../../rpc/server/runtime-rpc-agent-broker'
import {
  KNOTPORT_SCRUB_SAFE_LAUNCH_ENV,
  KNOTPORT_SCRUB_SAFE_PANE_ENV
} from '../../../../shared/agent-hook-listener/transport/agent-hook-scrub-safe-env'
import { KNOTPORT_STRUCTURED_SESSION_ENV } from '../../../../shared/agent-launch/environment/structured-session-marker'
import { withCliRuntimeOnPath } from '../../../../shared/shell/command-resolution/node-cli-command-resolution'
import { withCliRuntimeOnPathAsync } from '../../../../shared/shell/command-resolution/node-cli-command-async-resolution'
import { prependKnotportCliDirToChildPath } from '../../../cli/launchers/knotport-cli-child-path'
import { AGENT_HOOK_RUNTIME_ENV_KEYS } from '../../../ipc/pty/host-env/spawn-env-keys'
import { REMOTE_RUNTIME_SELECTOR_ENV_KEYS } from '../../../ipc/pty/host-env/inherited-knotport-identity-env'
import { resolveStructuredWorkerIdentityForSession } from '../../orchestration/terminal-authority/structured-sessions/structured-worker-authority'
import { LAYOUT_OWNER_ENV_KEYS } from '../../../../shared/workspace-layout/layout-owner-startup'
import {
  isSensitiveInheritedEnvVar,
  SENSITIVE_INHERITED_ENV_KEYS
} from '../../../../shared/native-chat/settings/native-chat-shell-environment'

/** Substituted by the dark builds (config/dark-build-switches.cjs); undeclared elsewhere. */
declare const KNOTPORT_LAYOUT_OWNER: 'window' | 'main' | undefined

/** Remove inherited pane identity so hooks and the CLI cannot attribute the chat to the host's launching pane; the seal keeps a worker's own handle. */
export const STRUCTURED_CHILD_ENV_TO_DELETE: readonly string[] = [
  'KNOTPORT_PANE_KEY',
  'KNOTPORT_TAB_ID',
  'KNOTPORT_WORKTREE_ID',
  'KNOTPORT_WORKSPACE_ID',
  'KNOTPORT_TERMINAL_HANDLE',
  'KNOTPORT_AGENT_LAUNCH_TOKEN',
  KNOTPORT_SCRUB_SAFE_PANE_ENV,
  KNOTPORT_SCRUB_SAFE_LAUNCH_ENV,
  ...AGENT_HOOK_RUNTIME_ENV_KEYS,
  // Knotport's own layout path, as in terminals (build-mode-env.ts).
  // oxlint-disable-next-line unicorn/no-typeof-undefined -- undeclared outside dark builds; a bare read throws.
  ...(typeof KNOTPORT_LAYOUT_OWNER !== 'undefined' && KNOTPORT_LAYOUT_OWNER === 'main'
    ? LAYOUT_OWNER_ENV_KEYS
    : [])
]

export type SealedStructuredSessionChild = {
  env: Record<string, string>
  /** Removed from what the child inherits, after `env` is laid over it. */
  envToDelete: string[]
  /** Reapply session identity when agents rebuild command env. Exclude the child-only spawn token and PATH, which would freeze login-shell restoration; Codex core already inherits PATH. */
  commandEnv: Record<string, string>
}

/** Sensitive env keys absent from the child's explicit env, deleted so parent process.env cannot leak them. */
export function ungrantedSensitiveEnvToDelete(
  childEnv: Readonly<Record<string, string>>,
  inheritedProcessEnv: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): string[] {
  const normalize = (key: string): string => (platform === 'win32' ? key.toUpperCase() : key)
  const granted = new Set(Object.keys(childEnv).map(normalize))
  const toDelete = new Set<string>()
  for (const key of SENSITIVE_INHERITED_ENV_KEYS) {
    if (!granted.has(normalize(key))) {
      toDelete.add(key)
    }
  }
  for (const key of Object.keys(inheritedProcessEnv)) {
    if (isSensitiveInheritedEnvVar(key) && !granted.has(normalize(key))) {
      toDelete.add(key)
    }
  }
  return [...toDelete]
}

/** Strip the inherited keys composition names; sealed identity keys survive. Put cliRuntimeCommand's directory behind this app's CLI so the Node launcher finds its runtime. */
export function sealStructuredSessionChild(input: {
  sessionId: string
  spawnToken: string
  sandbox?: AgentSandboxLaunchOptions
  env: Record<string, string>
  commandEnv?: Readonly<Record<string, string>>
  inheritedEnvToDelete: readonly string[]
  cliRuntimeCommand?: string
  inheritedProcessEnv?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
}): SealedStructuredSessionChild {
  const platform = input.platform ?? process.platform
  // Why: pair before naming the child so this app's CLI dir stays ahead of a runtime dir holding another `knotport`.
  const paired = input.cliRuntimeCommand
    ? withCliRuntimeOnPath(input.cliRuntimeCommand, input.env, { platform })
    : input.env
  const identity = childIdentity(
    input.sessionId,
    input.spawnToken,
    paired,
    input.commandEnv,
    input.sandbox
  )
  const named = new Set([
    ...Object.keys(identity.commandEnv),
    KNOTPORT_AGENT_SESSION_SPAWN_TOKEN_ENV
  ])
  const envToDelete = [
    ...new Set([
      ...input.inheritedEnvToDelete.filter((key) => !named.has(key)),
      ...ungrantedSensitiveEnvToDelete(identity.env, input.inheritedProcessEnv, platform)
    ])
  ]
  return {
    env: { ...identity.env, [KNOTPORT_AGENT_SESSION_SPAWN_TOKEN_ENV]: input.spawnToken },
    envToDelete,
    commandEnv: identity.commandEnv
  }
}

/** Async counterpart to sealStructuredSessionChild, keeping runtime PATH pairing off the main thread. */
export async function sealStructuredSessionChildAsync(input: {
  sessionId: string
  spawnToken: string
  sandbox?: AgentSandboxLaunchOptions
  env: Record<string, string>
  commandEnv?: Readonly<Record<string, string>>
  inheritedEnvToDelete: readonly string[]
  cliRuntimeCommand?: string
  inheritedProcessEnv?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
}): Promise<SealedStructuredSessionChild> {
  const platform = input.platform ?? process.platform
  const paired = input.cliRuntimeCommand
    ? await withCliRuntimeOnPathAsync(input.cliRuntimeCommand, input.env, { platform })
    : input.env
  const identity = childIdentity(
    input.sessionId,
    input.spawnToken,
    paired,
    input.commandEnv,
    input.sandbox
  )
  const named = new Set([
    ...Object.keys(identity.commandEnv),
    KNOTPORT_AGENT_SESSION_SPAWN_TOKEN_ENV
  ])
  const envToDelete = [
    ...new Set([
      ...input.inheritedEnvToDelete.filter((key) => !named.has(key)),
      ...ungrantedSensitiveEnvToDelete(identity.env, input.inheritedProcessEnv, platform)
    ])
  ]
  return {
    env: { ...identity.env, [KNOTPORT_AGENT_SESSION_SPAWN_TOKEN_ENV]: input.spawnToken },
    envToDelete,
    commandEnv: identity.commandEnv
  }
}

function childIdentity(
  sessionId: string,
  spawnToken: string,
  childEnv: Record<string, string>,
  extraCommandEnv?: Readonly<Record<string, string>>,
  sandbox?: AgentSandboxLaunchOptions
): { env: Record<string, string>; commandEnv: Record<string, string> } {
  const identity = resolveStructuredWorkerIdentityForSession(sessionId, null)
  const envBotToken = childEnv[BOT_TOOLS_TOKEN_ENV]?.trim()
  const commandOnlyBotToken = !envBotToken
    ? extraCommandEnv?.[BOT_TOOLS_TOKEN_ENV]?.trim()
    : undefined
  const botToken = envBotToken || commandOnlyBotToken
  const botId = botToken ? botToolRelay.botOf(botToken) : null
  const brokerEndpoint = getActiveAgentBrokerEndpoint()
  const capabilityEnv: Record<string, string> = {}
  const existingCapToken =
    childEnv[AGENT_CAPABILITY_TOKEN_ENV]?.trim() ||
    extraCommandEnv?.[AGENT_CAPABILITY_TOKEN_ENV]?.trim()
  const existingBrokerEndpoint =
    childEnv[AGENT_RPC_ENDPOINT_ENV]?.trim() || extraCommandEnv?.[AGENT_RPC_ENDPOINT_ENV]?.trim()
  if (
    botId &&
    !existingCapToken &&
    (!sandbox ||
      (sandbox.actsFor === 'owner' && !sandbox.tainted && sandbox.profile !== 'confined-chat'))
  ) {
    const { token, payload } = issueSessionCapabilityToken({
      principalKind: 'bot',
      botId,
      sessionId,
      actsFor: 'owner',
      tainted: false
    })
    capabilityEnv[AGENT_CAPABILITY_TOKEN_ENV] = token
    const githubScope = sandbox?.githubBrokerScope
    if (
      commandOnlyBotToken &&
      githubScope &&
      'repository' in githubScope &&
      githubScope.botTurnSpawnToken === spawnToken
    ) {
      // The shell's command-only identity is minted separately from the guard's GitHub parent.
      botOwnerGithubLaunch(sessionId, spawnToken)?.bindCommandParent(payload)
    }
    if (brokerEndpoint && !existingBrokerEndpoint) {
      capabilityEnv[AGENT_RPC_ENDPOINT_ENV] = brokerEndpoint
    }
  }
  const baseNamed: Record<string, string> = {
    ...(identity ? { KNOTPORT_TERMINAL_HANDLE: identity.handle } : {}),
    [KNOTPORT_AGENT_SESSION_ID_ENV]: sessionId,
    [KNOTPORT_STRUCTURED_SESSION_ENV]: '1'
  }
  // Codex keeps bot tokens in commandEnv only so shell snapshots never persist them on disk.
  const env = { ...childEnv, ...baseNamed, ...(commandOnlyBotToken ? {} : capabilityEnv) }
  return {
    env,
    commandEnv: { ...baseNamed, ...capabilityEnv, ...applyThisAppCli(env) }
  }
}

/** Without an installed app environment, no user-data root is known; inventing one would write the CLI shim into the wrong directory. */
function applyThisAppCli(env: Record<string, string>): Record<string, string> {
  delete env.KNOTPORT_CLI_COMMAND
  if (!hasAppEnvironment()) {
    return {}
  }
  const app = getAppEnvironment()
  const userDataPath = app.getPath('userData')
  const isPackaged = app.isPackaged()
  const set: Record<string, string> = { KNOTPORT_USER_DATA_PATH: userDataPath }
  for (const key of REMOTE_RUNTIME_SELECTOR_ENV_KEYS) {
    set[key] = ''
  }
  Object.assign(env, set)
  const launcher = prependKnotportCliDirToChildPath(env, {
    isPackaged,
    userDataPath,
    resourcesPath: process.resourcesPath ?? null
  })
  if (launcher) {
    set.KNOTPORT_CLI_COMMAND = launcher
    env.KNOTPORT_CLI_COMMAND = launcher
  } else {
    console.warn(
      "[structured-session] This app's CLI launcher did not resolve; the session's child has no KNOTPORT_CLI_COMMAND."
    )
  }
  return set
}

/** A sealed child's environment without its caller identity; the structured marker stays, so
 *  Knotport's CLI refuses to guess a caller rather than name another chat. */
export function withoutCallerIdentity(
  env: Readonly<Record<string, string>>,
  envToDelete: readonly string[]
): { env: Record<string, string>; envToDelete: string[] } {
  const identityKeys = [...CALLER_IDENTITY_ENV, ...AGENT_BROKER_SESSION_ENV]
  const kept = Object.fromEntries(
    Object.entries(env).filter(([key]) => !identityKeys.includes(key))
  )
  return { env: kept, envToDelete: [...new Set([...envToDelete, ...identityKeys])] }
}

/** A chat's seal with no caller, for a shared tool process that a non-chat spawn may start: it keeps
 *  this environment for every later chat, so it carries the marker and this app's CLI too. */
export function sealSharedToolProcessChild(
  env: Readonly<Record<string, string>>,
  envToDelete: readonly string[]
): { env: Record<string, string>; envToDelete: string[] } {
  const sealed: Record<string, string> = { ...env, [KNOTPORT_STRUCTURED_SESSION_ENV]: '1' }
  applyThisAppCli(sealed)
  return withoutCallerIdentity(sealed, [...envToDelete, ...STRUCTURED_CHILD_ENV_TO_DELETE])
}
