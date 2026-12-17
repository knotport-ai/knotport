import { basename } from 'node:path'
import {
  awaitProviderChildSpawn,
  directOwnerUnreaped,
  ignoreProviderTransportError,
  type ProviderChild
} from './provider-child'
import { ProviderStderrTail, STDERR_TAIL_MAX_CHARS } from './provider-stderr-tail'
import { DirectProviderChild } from './direct-provider-child'
import { registerAgentProcess } from '../memory/agent-process-registry'
import { noteRuntimeReleaseUser } from '../node-runtime/managed-runtime-release-users'
import { spawnProviderProcess, type ProviderProcessSpawner } from './provider-process-spawn'
import { RetryableProcessExitProof } from '@knotport/process-host/retryable-process-exit-proof'
import type { ProviderProcessLaunch } from './provider-process-launch'
import { processEnvWithoutAgentSession } from '../../shared/agent-launch/startup/parent-agent-session-env'
import {
  PROVIDER_BRIEF_SIGTERM_GRACE_MS,
  PROVIDER_SUPERVISOR_MAX_STOP_MS,
  createProviderSpawnSpec,
  type ProviderSupervisorLifetime
} from './provider-process-supervisor'
import {
  terminateProviderProcessTree,
  type ProviderProcessTeardownVerdict
} from './provider-process-teardown'
import type { DescendantTreeVerdict } from '../pty/process-retirement/pty-descendant-exit-verification'
import type { ProviderSpawnAbsence } from './provider-executable-missing'
import { reportProviderLaunchFailure } from './provider-launch-failure'
import {
  acceptProviderWriterClose,
  closeProviderProcess,
  rootOnlyProviderClosePolicy,
  type ProviderProcessCloseOptions,
  type ProviderProcessClosePolicy,
  type ProviderProcessCloseResult,
  type ProviderProcessTree
} from './provider-process-close'

export { STDERR_TAIL_MAX_CHARS }

export type ProviderProcessExit = {
  code: number | null
  signal: NodeJS.Signals | null
  processless: boolean
  /** Root absence is known independently of the missing CLI wait status. */
  outcomeLost?: true
}

type ManagedProviderProcessOptions = {
  site: string
  /** Defaults to the root-only policy; only a provider with its own reaper overrides it. */
  policy?: (supervised: boolean) => ProviderProcessClosePolicy
  spawnImpl?: ProviderProcessSpawner
  /** False keeps the launch in this app even where the agent host is available. */
  allowHost?: boolean
  /** Native owner path for a host without the app's resources (the terminal daemon). */
  ownerExecutable?: string
  platform?: NodeJS.Platform
  inheritedEnv?: NodeJS.ProcessEnv
  /** Defaults to accepting root exit or delivered writer termination without descendant proof. */
  acceptClose?: (result: ProviderProcessCloseResult) => boolean
  /** Defaults to `session`; a one-shot's stdin end completes its request instead of stopping it. */
  lifetime?: ProviderSupervisorLifetime
  onOutput?: () => void
  /** Each stderr line, `cut` past `stderrLineMaxChars`; true withholds it from the tail. */
  onStderrLine?: (line: string, cut: boolean) => boolean
  /** Classification prefix cap; independent of the retained stderr tail size. */
  stderrLineMaxChars?: number
}

export type ManagedProviderProcess = {
  child: ProviderChild
  supervised: boolean
  /** The spawn failed before a process existed: absence is proven, but no exit was observed. */
  readonly processless: boolean
  /** `exited` proves absence, including processless spawn or group cleanup with lost outcome. */
  readonly rootVerdict: DescendantTreeVerdict
  /** A real CLI exit status was observed; absence or a processless spawn is not an outcome. */
  readonly rootExitObserved: boolean
  /** Retained close evidence on this handle; a late root event keeps its earlier diagnostic. */
  readonly lastCloseResult: ProviderProcessCloseResult | null
  /** First exit observation, including processless spawn failure; null before either is observed. */
  readonly exitStatus: ProviderProcessExit | null
  readonly exitPromise: Promise<void>
  /** Direct or supervisor-reported ENOENT for the provider executable. */
  readonly executableMissing: boolean
  /** What that ENOENT proves absent; the working folder, not the CLI, when the cwd is gone. */
  readonly spawnAbsence: ProviderSpawnAbsence | null
  /** The last 8 KiB of stderr, which the managed process drains so the child never blocks on it. */
  stderrTail(): string
  /** Stops stderr capture after retirement while leaving an inherited pipe open and draining. */
  detachStderr?: () => void
  onExit(listener: (exit: ProviderProcessExit) => void): void
  terminateTree(): Promise<ProviderProcessTeardownVerdict>
  /** A close joining one already in flight shares that close's grace. */
  close(
    tree?: ProviderProcessTree,
    options?: ProviderProcessCloseOptions
  ): Promise<ProviderProcessCloseResult>
  /** Writer retirement can finish while explicitly stricter tree cleanup remains retryable. */
  closeWriter(
    tree: ProviderProcessTree,
    options?: ProviderProcessCloseOptions
  ): Promise<ProviderProcessCloseResult>
}

export function spawnManagedProviderProcess(
  launch: ProviderProcessLaunch,
  options: ManagedProviderProcessOptions
): ManagedProviderProcess {
  const platform = options.platform ?? process.platform
  const closePolicy = options.policy ?? rootOnlyProviderClosePolicy
  const spec = createProviderSpawnSpec(
    launch,
    options.inheritedEnv ?? processEnvWithoutAgentSession(platform),
    platform,
    {
      // Owner death must request the same close as an explicit provider close.
      closeRequest: closePolicy(true).signalSupervisorOnClose
        ? 'stdin-end-and-sigterm'
        : 'stdin-end',
      ...(options.lifetime ? { lifetime: options.lifetime } : {}),
      ...(options.ownerExecutable ? { ownerExecutable: options.ownerExecutable } : {})
    }
  )
  const policy = closePolicy(spec.supervised)
  if (spec.supervised && !(policy.gracefulExitMs >= PROVIDER_SUPERVISOR_MAX_STOP_MS)) {
    throw new RangeError(
      `Supervised provider graceful exit must wait at least ${PROVIDER_SUPERVISOR_MAX_STOP_MS} ms; received ${policy.gracefulExitMs} ms`
    )
  }
  const child = spawnProviderProcess(spec, options.spawnImpl, options.allowHost)
  const listeners = new Set<(exit: ProviderProcessExit) => void>()
  let observed: ProviderProcessExit | null = null
  let spawnFailed = false
  let absence: ProviderSpawnAbsence | null = null
  let checking: Promise<Error> | undefined
  let lastCloseResult: ProviderProcessCloseResult | null = null
  const exitProof = new RetryableProcessExitProof(options.acceptClose ?? acceptProviderWriterClose)
  let stderrDetached = false
  const stderr = new ProviderStderrTail(child, options)
  let resolveExit = (): void => {}
  const exitPromise = new Promise<void>((resolve) => {
    resolveExit = resolve
  })
  // Once the process exits or its pipes close, its pid can name another process.
  let releaseAgentMemory: (() => void) | null = null
  let agentMemoryRetired = false
  const retireAgentMemory = (): void => {
    agentMemoryRetired = true
    releaseAgentMemory?.()
    releaseAgentMemory = null
  }
  const onChildExit = (code: number | null, signal: NodeJS.Signals | null): void =>
    observeExit({
      code,
      signal,
      processless: false,
      ...(child.outcomeLost ? { outcomeLost: true } : {})
    })
  const onChildError = (error: unknown): void => {
    spawnFailed ||= child.pid === undefined
    if (!(error instanceof Error)) {
      return
    }
    if ('providerSpawnAbsence' in error) {
      const kind = error.providerSpawnAbsence
      if (kind === 'launchFolder' || kind === 'executable') {
        absence = kind
      }
    } else if (spawnFailed && 'code' in error && error.code === 'ENOENT') {
      // Unsupervised spawns have no owner to classify ENOENT before reporting it.
      checking ??= reportProviderLaunchFailure(error, spec, onChildError)
    }
  }
  const onChildClose = (code: number | null, signal: NodeJS.Signals | null): void => {
    retireAgentMemory()
    if (spawnFailed && child.pid === undefined) {
      const finish = () => observeExit({ code, signal, processless: true })
      if (checking) {
        void checking.then(finish, finish)
      } else {
        finish()
      }
    }
  }
  const releaseChildErrorListener = (): void => {
    child.off('error', onChildError)
    child.off('error', ignoreProviderTransportError)
    child.on('error', ignoreProviderTransportError)
  }
  const observeExit = (exit: ProviderProcessExit): void => {
    if (observed) {
      return
    }
    observed = exit
    child.off('exit', onChildExit).off('close', onChildClose)
    if (stderrDetached) {
      releaseChildErrorListener()
    }
    retireAgentMemory()
    resolveExit()
    listeners.forEach((listener) => listener(exit))
    listeners.clear()
  }
  const detachStderr = (): void => {
    if (stderrDetached) {
      return
    }
    stderrDetached = true
    stderr.detach()
    if (observed) {
      releaseChildErrorListener()
    }
  }
  child.on('exit', onChildExit).on('error', onChildError).on('close', onChildClose)
  // Hosted launches publish their pid only once the agent host starts them.
  void awaitProviderChildSpawn(child).then(() => {
    // A chat running Knotport's copy holds that release until it exits.
    void noteRuntimeReleaseUser([spec.command, ...spec.args], child.pid)
    if (child.pid !== undefined && !agentMemoryRetired && !child.numericIdentityRetired) {
      // A directly spawned owner keeps its pid until reaped, so its tree (what it still holds after the
      // CLI exits) counts until then. Otherwise, once the leader exits or its outcome is lost, its pid
      // can be reused while cleanup still runs.
      releaseAgentMemory = registerAgentProcess(
        (child instanceof DirectProviderChild ? child.raw.pid : undefined) ?? child.pid,
        child.pid,
        () =>
          (child instanceof DirectProviderChild ? directOwnerUnreaped(child.raw) : undefined) ??
          (child.leaderExited !== true && child.numericIdentityRetired !== true)
      )
    }
  })
  const rootVerdict = (): DescendantTreeVerdict =>
    observed ? 'exited' : child.pid === undefined ? 'unverifiable' : 'live'
  const terminateTree = (): Promise<ProviderProcessTeardownVerdict> =>
    terminateProviderProcessTree(child, {
      site: options.site,
      platform,
      supervised: spec.supervised
    })

  const knownWriterClose = (tree?: ProviderProcessTree): ProviderProcessCloseResult | null => {
    if (!lastCloseResult?.killDelivered && tree?.killDelivered) {
      lastCloseResult = { root: rootVerdict(), tree: tree.treeVerdict, killDelivered: true }
    }
    return lastCloseResult?.killDelivered ? lastCloseResult : null
  }

  const close = (
    tree?: ProviderProcessTree,
    closeOptions?: ProviderProcessCloseOptions
  ): Promise<ProviderProcessCloseResult> =>
    exitProof.run(async () => {
      const known = knownWriterClose(tree)
      if (known && !options.acceptClose) {
        return known
      }
      if (observed && !tree) {
        const result: ProviderProcessCloseResult = { root: 'exited', tree: null }
        lastCloseResult ??= result
        return result
      }
      const result = await closeProviderProcess({
        child,
        exitPromise,
        rootVerdict,
        supervised: spec.supervised,
        policy,
        tree,
        terminateTree,
        ...(closeOptions?.grace === 'brief'
          ? { briefGraceMs: PROVIDER_BRIEF_SIGTERM_GRACE_MS }
          : {})
      })
      lastCloseResult = {
        ...result,
        ...(lastCloseResult?.killDelivered || tree?.killDelivered ? { killDelivered: true } : {})
      }
      return lastCloseResult
    })

  return {
    child,
    supervised: spec.supervised,
    exitPromise,
    get exitStatus() {
      return observed
    },
    get processless() {
      return observed?.processless ?? false
    },
    get rootVerdict() {
      return rootVerdict()
    },
    get rootExitObserved() {
      return observed !== null && !observed.processless && !observed.outcomeLost
    },
    get executableMissing() {
      return absence === 'executable'
    },
    get spawnAbsence() {
      return absence
    },
    stderrTail: () => {
      const tail = stderr.read()
      if (
        basename(launch.command) !== 'knotport-guard' ||
        !/operation not permitted|permission denied|\bEPERM\b/iu.test(tail)
      ) {
        return tail
      }
      return `${
        tail
      }\nKnotport ran this command inside the session sandbox. For a project file, open the session in that project or attach the file to this chat. Use the configured account connection for credentials.`
    },
    detachStderr,
    get lastCloseResult() {
      return lastCloseResult
    },
    onExit(listener) {
      if (observed) {
        listener(observed)
      } else {
        listeners.add(listener)
      }
    },
    terminateTree,
    close,
    closeWriter(tree, closeOptions) {
      const known = knownWriterClose(tree)
      return known ? Promise.resolve(known) : close(tree, closeOptions)
    }
  }
}
