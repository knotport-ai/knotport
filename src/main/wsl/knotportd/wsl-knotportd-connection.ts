/** One in-memory connection per distro: C4 launch, C5 stdio bridge and loopback-rewritten pairing. Rebind when knotportd moves ports; C7 persists onChange results. */
import type {
  WslKnotportdConnection,
  WslKnotportdConnectionDependencies
} from './wsl-knotportd-connection-types'
import {
  assertWslDistroMayStart,
  isQuietConnectFailure,
  WslKnotportdConnectionSupersededError,
  WslKnotportdLaunchDeferredError,
  joinUnlessRefused
} from './wsl-knotportd-connection-errors'

import { errorMessage } from '../../../shared/errors/error-message'
import { parsePairingCode } from '../../../shared/remote-runtime/pairing/pairing'
import type { PairingOffer } from '../../../shared/remote-runtime/pairing/mobile-relay-pairing-offer'

import {
  wslConnectFailedStatus,
  wslAddProgressReporter,
  type WslKnotportdConnectionStatus
} from './wsl-knotportd-connection-status'
import { wslDistroHolderKey } from '../discovery/wsl-distro-holder-record'
import {
  defaultWslKnotportdEnvironmentId,
  deployAndLaunchWslKnotportd
} from './wsl-knotportd-deploy'
import type { WslKnotportdLaunch } from './wsl-knotportd-launch-contract'
import { createWslKnotportdHostTransport } from './wsl-knotportd-host-transport'
import { resolveWslKnotportdPairing } from './wsl-knotportd-pairing-identity'
import { trackWslKnotportdHostEnvironment } from './wsl-knotportd-host-environments'
import { listenWslKnotportdStdioBridgeOnPreferredPort } from './wsl-knotportd-stdio-bridge'
import { wslConnectDeploySpawns } from './wsl-knotportd-connect-stop-fence'
import type {
  WslKnotportdConnectOptions,
  WslKnotportdConnectStatus,
  ActiveWslKnotportdConnection,
  InFlightWslKnotportdConnect
} from './wsl-knotportd-connect-options'
import { launchChangesConnection } from './wsl-knotportd-connect-options'
export * from './wsl-knotportd-connect-options'

const CONNECTING: WslKnotportdConnectionStatus = { state: 'connecting' }
const READY: WslKnotportdConnectionStatus = { state: 'ready', census: null }

export class WslKnotportdConnectionManager {
  private readonly active = new Map<string, ActiveWslKnotportdConnection>()
  private readonly inFlight = new Map<string, InFlightWslKnotportdConnect>()
  private readonly generations = new Map<string, number>()

  constructor(private readonly dependencies: WslKnotportdConnectionDependencies = {}) {}

  /** Joins a connect already running for this distro rather than racing a second bridge. */
  ensure(
    distro: string,
    options: WslKnotportdConnectOptions = {}
  ): Promise<WslKnotportdConnection> {
    const name = distro.trim()
    if (!name) {
      return Promise.reject(new Error('A WSL distro name is required'))
    }
    const key = wslDistroHolderKey(name)
    const pending = this.inFlight.get(key)
    if (pending) {
      if (!options.intent && (!pending.noBoot || options.requireRunning)) {
        return joinUnlessRefused(pending.promise, options, () => this.ensure(distro, options))
      }
      // Update/Force needs its own deploy, and a connect that may boot can't ride on one that may
      // not (it would refuse a stopped distro the user asked for); run after it instead.
      const generation = this.generation(key)
      return pending.promise
        .catch(() => {})
        .then(() => {
          if (this.generation(key) !== generation) {
            throw new WslKnotportdConnectionSupersededError(name)
          }
          return this.ensure(distro, options)
        })
    }
    const status = options.status ?? { pending: CONNECTING, ready: READY }
    // Unchanged live refresh stays quiet; liveness recovery must publish.
    // A no-boot connect may be refused quietly, so it must not leave the row on "Connecting";
    // an explicit status (liveness recovery) is still published.
    if (options.status || (!this.active.has(key) && !options.requireRunning)) {
      this.dependencies.onChange?.(name, this.get(name), status.pending)
    }
    const operation = this.connect(name, key, options, status).catch((error: unknown) => {
      // Liveness owns reconnect status; superseded and no-boot-refused connects publish nothing.
      if (!options.status && !isQuietConnectFailure(error)) {
        const deferral = error instanceof WslKnotportdLaunchDeferredError ? error.launch : null
        const failed = wslConnectFailedStatus(errorMessage(error), deferral)
        this.dependencies.onChange?.(name, this.get(name), failed)
      }
      throw error
    })
    const tracked: Promise<WslKnotportdConnection> = operation.finally(() => {
      if (this.inFlight.get(key)?.promise === tracked) {
        this.inFlight.delete(key)
      }
    })
    this.inFlight.set(key, { promise: tracked, noBoot: Boolean(options.requireRunning) })
    return tracked
  }

  /** Prefer persisted enrollment; only unrecorded hosts fall back to their live connection offer. */
  private async enrolledOffer(key: string, environmentId: string): Promise<PairingOffer | null> {
    const current = this.active.get(key)?.connection
    return (
      (await this.dependencies.getPairingOffer?.(environmentId)) ??
      (current?.environmentId === environmentId ? parsePairingCode(current.pairingOffer) : null)
    )
  }

  get(distro: string): WslKnotportdConnection | null {
    return this.active.get(wslDistroHolderKey(distro))?.connection ?? null
  }

  /** A connect is running for this distro, so `get` may still name the server it replaces. */
  isConnecting(distro: string): boolean {
    return this.inFlight.has(wslDistroHolderKey(distro))
  }

  /** Liveness reports a status change for a distro, with whatever connection it has now. */
  publish(distro: string, status: WslKnotportdConnectionStatus): void {
    this.dependencies.onChange?.(distro, this.get(distro), status)
  }

  list(): WslKnotportdConnection[] {
    return [...this.active.values()].map((entry) => entry.connection)
  }

  async close(distro: string): Promise<void> {
    const key = wslDistroHolderKey(distro)
    this.generations.set(key, this.generation(key) + 1)
    const entry = this.active.get(key)
    if (!entry) {
      return
    }
    await this.drop(key, entry)
    this.dependencies.onChange?.(entry.connection.distro, null, { state: 'closed' })
  }

  /**
   * Ends the loopback listener but keeps the published status: once knotportd idled out or the distro
   * stopped, any dial to it would spawn wsl.exe and boot the distro again.
   */
  async retireListener(distro: string): Promise<void> {
    const key = wslDistroHolderKey(distro)
    const entry = this.active.get(key)
    // A user connect in flight owns the next entry; retiring it would undo that connect.
    if (entry && !this.inFlight.has(key)) {
      await this.drop(key, entry)
    }
  }

  /** Retires one bridge; unlike close, a connect queued behind it still runs. */
  private async drop(key: string, entry: ActiveWslKnotportdConnection): Promise<void> {
    if (this.active.get(key) === entry) {
      this.active.delete(key)
    }
    await entry.forward.close()
    trackWslKnotportdHostEnvironment(entry.connection, null)
  }

  async dispose(): Promise<void> {
    const keys = new Set([...this.active.keys(), ...this.inFlight.keys()])
    await Promise.all([...keys].map((key) => this.close(key)))
  }

  private generation(key: string): number {
    return this.generations.get(key) ?? 0
  }

  private async connect(
    distro: string,
    key: string,
    options: WslKnotportdConnectOptions,
    status: WslKnotportdConnectStatus
  ): Promise<WslKnotportdConnection> {
    // Taken before any await, so a close during the running-list read still supersedes this.
    const generation = this.generation(key)
    const stillCurrent = (): boolean => this.generation(key) === generation
    await assertWslDistroMayStart(distro, options.requireRunning, stillCurrent)
    const environmentId = options.environmentId ?? defaultWslKnotportdEnvironmentId(distro)
    const label = options.label ?? distro
    const target = { kind: 'wsl', id: environmentId, distro, label } as const
    const transport =
      this.dependencies.createTransport?.(target) ?? createWslKnotportdHostTransport({ target })
    const spawns = wslConnectDeploySpawns(distro, transport, this.dependencies, options)
    // Relaunch stopped knotportd on each connect so distro restarts recover.
    const launch = await (this.dependencies.deployAndLaunch ?? deployAndLaunchWslKnotportd)(
      distro,
      {
        environmentId,
        label,
        intent: options.intent,
        pastLiveTerminals: options.pastLiveTerminals,
        pairedOffer: await this.enrolledOffer(key, environmentId),
        signal: options.signal,
        // Only a connect that showed "Connecting" says what it waits for and which step it is on.
        ...wslAddProgressReporter((pending) => {
          if (
            !options.status &&
            !options.requireRunning &&
            !this.active.has(key) &&
            stillCurrent()
          ) {
            this.dependencies.onChange?.(distro, null, pending)
          }
        }),
        ...spawns.options
      }
    ).finally(spawns.dispose)
    if (launch.outcome === 'deferred') {
      throw new WslKnotportdLaunchDeferredError(launch)
    }
    if (this.generation(key) !== generation) {
      throw new WslKnotportdConnectionSupersededError(distro)
    }
    const current = this.active.get(key)
    const persisted = (await this.dependencies.getPairingOffer?.(environmentId)) ?? null
    const paired = persisted ?? (await this.enrolledOffer(key, environmentId))
    // Repair only persisted enrollment; an in-progress Add has no stored record to repair.
    const recovery =
      persisted && this.dependencies.pairingRecovery
        ? { ...this.dependencies.pairingRecovery, environmentId }
        : undefined
    if (
      current &&
      current.connection.remotePort === launch.port &&
      current.connection.environmentId === environmentId
    ) {
      const pairingOffer = await resolveWslKnotportdPairing(
        launch,
        current.connection.localPort,
        paired,
        this.dependencies.verifyIdentity,
        recovery
      ).catch(async (error: unknown) => {
        // Retire the rejected bridge or publishing its stale token would overwrite pairing repaired by the gate.
        await this.drop(key, current)
        throw error
      })
      if (this.generation(key) !== generation) {
        throw new WslKnotportdConnectionSupersededError(distro)
      }
      return this.refreshOffer(
        key,
        current,
        launch,
        pairingOffer,
        options.status ? status.ready : null
      )
    }
    // Port changes invalidate the old bridge; reuse its local port, else the recorded one, when possible.
    const preferredLocalPort =
      current?.connection.localPort ??
      options.localPort ??
      (await this.dependencies.recordedLocalPort?.(environmentId)) ??
      0
    if (current) {
      await this.drop(key, current)
      this.dependencies.onChange?.(distro, null, status.pending)
    }
    const forward = await listenWslKnotportdStdioBridgeOnPreferredPort(
      transport,
      {
        environmentId,
        distro,
        remotePort: launch.port,
        localPort: preferredLocalPort,
        label: `Knotport server in WSL: ${label}`
      },
      this.dependencies.listen
    )
    try {
      if (this.generation(key) !== generation) {
        throw new WslKnotportdConnectionSupersededError(distro)
      }
      const pairingOffer = await resolveWslKnotportdPairing(
        launch,
        forward.entry.localPort,
        paired,
        this.dependencies.verifyIdentity,
        recovery
      )
      if (this.generation(key) !== generation) {
        throw new WslKnotportdConnectionSupersededError(distro)
      }
      const entry: ActiveWslKnotportdConnection = {
        forward,
        connection: {
          distro,
          environmentId,
          localPort: forward.entry.localPort,
          remotePort: launch.port,
          fullVersion: launch.fullVersion,
          pid: launch.pid,
          linuxUser: launch.linuxUser,
          defaultLinuxUser: launch.defaultLinuxUser,
          pairingOffer,
          deferredUpdate: launch.deferredUpdate ?? null,
          close: () => this.closeEntry(key, entry)
        }
      }
      this.active.set(key, entry)
      trackWslKnotportdHostEnvironment(entry.connection, entry.connection)
      this.dependencies.onChange?.(distro, entry.connection, status.ready)
      return entry.connection
    } catch (error) {
      await forward.close()
      throw error
    }
  }

  private refreshOffer(
    key: string,
    entry: ActiveWslKnotportdConnection,
    launch: Extract<WslKnotportdLaunch, { outcome: 'ready' }>,
    pairingOffer: string,
    /** Reported even when nothing changed; null stays quiet then. */
    announce: WslKnotportdConnectionStatus | null
  ): WslKnotportdConnection {
    const deferredUpdate = launch.deferredUpdate ?? null
    const changed = launchChangesConnection(entry.connection, launch, pairingOffer)
    if (changed) {
      const { fullVersion, pid } = launch
      entry.connection = { ...entry.connection, pairingOffer, fullVersion, pid, deferredUpdate }
      this.active.set(key, entry)
    }
    trackWslKnotportdHostEnvironment(entry.connection, entry.connection)
    if (changed || announce) {
      this.dependencies.onChange?.(entry.connection.distro, entry.connection, announce ?? READY)
    }
    return entry.connection
  }

  private async closeEntry(key: string, entry: ActiveWslKnotportdConnection): Promise<void> {
    if (this.active.get(key) === entry) {
      await this.close(key)
    }
  }
}
