import { claimOrdinaryProviderProcess } from '../../security/ordinary-provider-input'
import { mayUseOrdinaryOwnerLaunch } from '../../security/ordinary-owner-execution'
import { nodeScriptEntrypoint } from '../../security/universal-agent-sandbox-roots'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { withKnotportClaudeChatEntrypoint } from '../../../shared/agent-launch/startup/claude-chat-entrypoint'
import { awaitProviderChildSpawn, type ProviderChild } from '../../provider-process/provider-child'
import type { ProviderProcessSpawner } from '../../provider-process/provider-process-spawn'
import type {
  McpServerConfig,
  SpawnOptions as ClaudeAgentSdkSpawnOptions
} from '@anthropic-ai/claude-agent-sdk'
import { spawnProcess } from '@knotport/process-host'
import {
  spawnManagedProviderProcess,
  type ManagedProviderProcess
} from '../../provider-process/managed-provider-process'
import { claudeChildClosePolicy, claudeChildCloseProven } from './claude-child-exit-proof-ladder'
import {
  launchRelayedProviderProcess,
  providerRelayRouteInstalled
} from '../../provider-relay/app-provider-relays'
import {
  directProviderSpawnAdmission,
  spawnWithProviderAdmission
} from '../../provider-relay/provider-relay-route'
import { CLAUDE_RELAY_WORK_MARKERS } from '../relay/claude-relay-markers'
import { claudeLaunchToolsKey, claudeRelayKeepFor } from '../relay/claude-relay-kept-mode'
import { ClaudeRelaySpawnStandIn } from '../relay/claude-relay-spawn-stand-in'
import { relayedClaudeChildTree } from '../relay/claude-relayed-child-tree'
import { claudeRelaySdkRecordTaking } from '../relay/claude-relay-sdk-record-taking'
import {
  createClaudeChildTreeReaper,
  type ClaudeChildTreeReaper
} from './claude-agent-sdk-exit-proof'
import {
  wrapAgentSpawnWithWorkspaceSandbox,
  type AgentSandboxLaunchOptions
} from '../../security/universal-agent-sandbox'

export type ClaudeCodeProcessSpawn = {
  /** SDK spawn hook; Knotport retains process ownership. */
  spawn: (options: ClaudeAgentSdkSpawnOptions) => ProviderChild
  readonly spawned: Promise<void>
  readonly child: ProviderChild | null
  readonly managed: ManagedProviderProcess | null
  /** Provider pid on POSIX; lease ownership also requires start time and spawn token. */
  readonly pid: number | undefined
  /** The spawn spec's verdict, so the close ladder never re-decides it. False until the SDK spawns. */
  readonly supervised: boolean
  /** Settles once `managed` exists; at once unless the launch goes through the terminal daemon. */
  readonly bound: Promise<void>
  /** The terminal daemon owns the agent (and reaps its group). */
  readonly relayed: boolean
  /** Knotport handled a message the SDK yielded; a relay acks only what was handled. */
  handled: (message: Record<string, unknown>) => void
  /** Descendant evidence for the close ladder; the daemon's own exit proof when relayed. */
  treeReaper: (exited: () => boolean) => ClaudeChildTreeReaper
}

function definedEnv(env: Record<string, string | undefined>): Record<string, string> {
  const next: Record<string, string> = {}
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined) {
      next[key] = value
    }
  }
  return next
}

function claudeSandboxLaunchOptions(
  existing: AgentSandboxLaunchOptions | undefined,
  env: Readonly<Record<string, string>>,
  platform: NodeJS.Platform
): AgentSandboxLaunchOptions {
  const homeDir = resolve(existing?.homeDir ?? env.HOME ?? homedir())
  const configuredClaudeDir = env.CLAUDE_CONFIG_DIR?.trim() || null
  const writableProfile = existing?.profile !== 'read-only' && existing?.profile !== 'confined-chat'
  return {
    ...existing,
    readableRoots: [
      // Bun uses the macOS timezone database during startup.
      ...(platform === 'darwin' ? ['/private/var/db/timezone'] : []),
      ...(configuredClaudeDir ? [] : [join(homeDir, '.claude.json')]),
      ...(existing?.readableRoots ?? [])
    ],
    writableRoots: [
      ...(writableProfile && !configuredClaudeDir ? [join(homeDir, '.claude')] : []),
      ...(existing?.writableRoots ?? [])
    ]
  }
}

/** Subscribes alongside the SDK's reader: an earlier listener would drain output it never sees. */
function observeStdoutWithReader(
  stdout: ProviderChild['stdout'],
  onStdout: (chunk: Buffer | string) => void
): void {
  const onSubscribe = (event: string | symbol): void => {
    if (event !== 'data' && event !== 'readable') {
      return
    }
    stdout.removeListener('newListener', onSubscribe)
    // Same tick as the reader, so no chunk can be emitted to one and not the other.
    stdout.on('data', onStdout)
  }
  stdout.on('newListener', onSubscribe)
}

// Knotport owns the child for PID-based exit proof and Windows .cmd quoting.
// POSIX owner watchers stop Claude if Knotport dies; Windows spawns Claude directly.
export function createClaudeCodeProcessSpawn(
  spawnImpl: ProviderProcessSpawner = spawnProcess,
  platform: NodeJS.Platform = process.platform,
  launch?: {
    pathToClaudeCodeExecutable: string
    prefixArgs?: readonly string[]
    /** The chat whose agent should run under the terminal daemon, so it outlives a restart. */
    relayChatKey?: string
    /** Its MCP servers, keyed in the relay's note so a reattach knows the set it launched with. */
    options?: { mcpServers?: Readonly<Record<string, McpServerConfig>> }
    /** Optional OS workspace sandbox and PATH-shim policy overrides. */
    sandbox?: AgentSandboxLaunchOptions
  },
  onStdout?: (chunk: Buffer | string) => void
): ClaudeCodeProcessSpawn {
  const relayChatKey = launch?.relayChatKey
  let managed: ManagedProviderProcess | null = null
  let relayed = false
  let taking: ReturnType<typeof claudeRelaySdkRecordTaking> | null = null
  let bound: Promise<void> = Promise.resolve()
  return {
    spawn: (options) => {
      const args = [...options.args]
      // The SDK runs script programs through a runtime, keeping the script at argv[0].
      const script = launch && /\.(?:js|mjs|ts|tsx|jsx)$/.test(launch.pathToClaudeCodeExecutable)
      args.splice(script ? 1 : 0, 0, ...(launch?.prefixArgs ?? []))
      const rawEnv = withKnotportClaudeChatEntrypoint(definedEnv(options.env), platform)
      const sandbox = claudeSandboxLaunchOptions(launch?.sandbox, rawEnv, platform)
      const ordinary = mayUseOrdinaryOwnerLaunch(sandbox, platform)
        ? sandbox.ordinaryOwnerLaunch
        : undefined
      if (ordinary && relayChatKey) {
        throw new Error('Ordinary owner execution requires a dedicated local provider')
      }
      const wrapped = wrapAgentSpawnWithWorkspaceSandbox({
        ...(relayChatKey ? { sessionId: relayChatKey } : {}),
        stdioCommands: Object.values(launch?.options?.mcpServers ?? {}).flatMap((server) => {
          if (!('command' in server) || typeof server.command !== 'string') {
            return []
          }
          const script = nodeScriptEntrypoint(server.command, server.args ?? [], options.cwd)
          return script ? [server.command, script] : [server.command]
        }),
        ...sandbox,
        command: options.command,
        args,
        cwd: options.cwd,
        env: rawEnv,
        platform
      })
      claimOrdinaryProviderProcess(sandbox, wrapped, platform)
      const processLaunch = {
        command: wrapped.command,
        args: wrapped.args,
        ...(options.cwd === undefined ? {} : { cwd: options.cwd })
      }
      const inheritedEnv = wrapped.env
      // SDK abort would kill the child outside Knotport's ladder, losing observed exit proof.
      const direct = (): ManagedProviderProcess =>
        spawnManagedProviderProcess(processLaunch, {
          spawnImpl,
          platform,
          inheritedEnv,
          site: 'claude-stream-json-teardown',
          policy: (supervised) => claudeChildClosePolicy(supervised, platform),
          acceptClose: claudeChildCloseProven
        })
      const tryRelay = relayChatKey !== undefined && providerRelayRouteInstalled()
      if (!tryRelay && !directProviderSpawnAdmission()) {
        managed = direct()
        if (onStdout) {
          observeStdoutWithReader(managed.child.stdout, onStdout)
        }
        // The SDK drains stderr only for its own local spawn; the managed process drains it here.
        return managed.child
      }
      // The SDK spawns synchronously; the daemon answers later, so its input waits in the stand-in.
      const standIn = new ClaudeRelaySpawnStandIn()
      if (onStdout) {
        observeStdoutWithReader(standIn.stdout, onStdout)
      }
      bound = (async () => {
        // A key that can't be made leaves the note without one: a later reattach starts afresh.
        const kept = tryRelay
          ? await launchRelayedProviderProcess(processLaunch, {
              chatKey: relayChatKey,
              markers: CLAUDE_RELAY_WORK_MARKERS,
              keep: claudeRelayKeepFor(
                args,
                await claudeLaunchToolsKey(launch?.options?.mcpServers).catch(() => '')
              ),
              inheritedEnv,
              only: 'spawn',
              exclusive: true
            })
          : null
        relayed = kept !== null
        const admit = directProviderSpawnAdmission()
        managed =
          kept?.managed ?? (admit ? await spawnWithProviderAdmission(admit, direct) : direct())
        if (kept) {
          taking = claudeRelaySdkRecordTaking(kept.child.stdout.relayRecords)
          // Same tick as the SDK's reader, so the tap sees every line it reads.
          if (standIn.stdout.listenerCount('data') + standIn.stdout.listenerCount('readable') > 0) {
            standIn.stdout.on('data', taking.observe)
          } else {
            observeStdoutWithReader(standIn.stdout, taking.observe)
          }
        }
        standIn.bind(managed.child)
      })().catch((error: unknown) => {
        const failure = error instanceof Error ? error : new Error(String(error))
        standIn.fail(failure)
        throw failure
      })
      return standIn
    },
    get spawned() {
      return bound.then(
        () => (managed ? awaitProviderChildSpawn(managed.child) : undefined),
        () => {}
      )
    },
    get child() {
      return managed?.child ?? null
    },
    get managed() {
      return managed
    },
    get pid() {
      return managed?.child.pid
    },
    get supervised() {
      return managed?.supervised ?? false
    },
    get bound() {
      return bound
    },
    get relayed() {
      return relayed
    },
    handled: (message) => taking?.handled(message),
    treeReaper: (exited) => {
      if (relayed || !managed) {
        return relayedClaudeChildTree(exited)
      }
      return createClaudeChildTreeReaper(managed.child, {
        site: 'claude-structured-child-close',
        exited,
        supervised: managed.supervised
      })
    }
  }
}
