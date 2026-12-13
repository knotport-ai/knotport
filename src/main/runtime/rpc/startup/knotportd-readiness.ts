import { waitForStartupPhases } from './startup-phase-wait'

/**
 * Startup phases a knotportd host finishes after its first RPC could arrive. A method that needs one
 * declares it (`requires`); the dispatcher waits a bounded time, then refuses retryably. Hosts that
 * never install a readiness (the desktop) have every feature open.
 */
export type KnotportdFeature = 'accounts' | 'sessionSearch' | 'orchestration' | 'unshownPlacement'

export const KNOTPORTD_FEATURES: readonly KnotportdFeature[] = [
  'accounts',
  'sessionSearch',
  'orchestration',
  'unshownPlacement'
]

// Long enough to ride out a cold start; short enough that a caller's own retry takes over.
export const KNOTPORTD_FEATURE_WAIT_MS = 10_000

export class KnotportdFeatureReadiness {
  private readonly pending = new Map<
    KnotportdFeature,
    { opened: Promise<void>; open: () => void }
  >()

  constructor(closed: readonly KnotportdFeature[] = []) {
    for (const feature of closed) {
      let open!: () => void
      const opened = new Promise<void>((resolve) => {
        open = resolve
      })
      this.pending.set(feature, { opened, open })
    }
  }

  isOpen(feature: KnotportdFeature): boolean {
    return !this.pending.has(feature)
  }

  open(feature: KnotportdFeature): void {
    this.pending.get(feature)?.open()
    this.pending.delete(feature)
  }

  /**
   * 'ready' once every feature is open; 'timeout' if any is still closed after `timeoutMs`;
   * 'aborted' as soon as any signal aborts (the client went away).
   */
  waitFor(
    features: readonly KnotportdFeature[],
    timeoutMs: number,
    signals: readonly (AbortSignal | undefined)[] = []
  ): Promise<'ready' | 'timeout' | 'aborted'> {
    const waits = features.flatMap((feature) => this.pending.get(feature)?.opened ?? [])
    return waitForStartupPhases(waits, timeoutMs, signals)
  }
}

// One runtime per knotportd process; the desktop's never installs one, so all features read open.
let current = new KnotportdFeatureReadiness()

export function knotportdFeatureReadiness(): KnotportdFeatureReadiness {
  return current
}

/** knotportd startup: every feature starts closed and opens where its phase finishes. */
export function installKnotportdFeatureReadiness(): KnotportdFeatureReadiness {
  current = new KnotportdFeatureReadiness(KNOTPORTD_FEATURES)
  return current
}

export function _resetKnotportdFeatureReadinessForTests(): void {
  current = new KnotportdFeatureReadiness()
}

/** A method's startup needs: fixed, or read from its parsed params (an agent launch, not a shell). */
export type KnotportdFeatureRequirement<P = never> =
  | readonly KnotportdFeature[]
  | ((params: P) => readonly KnotportdFeature[])

export function resolveKnotportdFeatureRequirement<P>(
  requires: KnotportdFeatureRequirement<P> | undefined,
  params: P
): readonly KnotportdFeature[] {
  return typeof requires === 'function' ? requires(params) : (requires ?? [])
}

/**
 * The wait for a method's required features, or null when nothing is closed, so ungated dispatch
 * keeps its synchronous start. Refuses with the existing retryable `runtime_unavailable`, also when
 * the request or its connection ends while waiting: the handler must never run for a caller that
 * left (a streaming handler's close cleanup would never fire; a retried mutation would run twice).
 */
export function rpcMethodFeatureWait(
  requires: readonly KnotportdFeature[],
  signals: readonly (AbortSignal | undefined)[] = [],
  timeoutMs = KNOTPORTD_FEATURE_WAIT_MS
): Promise<void> | null {
  if (!requires.some((feature) => !current.isOpen(feature))) {
    return null
  }
  return current.waitFor(requires, timeoutMs, signals).then((outcome) => {
    if (outcome !== 'ready') {
      throw new Error('runtime_unavailable')
    }
  })
}

/** Adds `feature` to each method of a family, e.g. every `orchestration.*` method. */
export function requiringKnotportdFeature<
  M extends { readonly requires?: KnotportdFeatureRequirement<never> }
>(feature: KnotportdFeature, methods: readonly M[]): M[] {
  return methods.map((method) => {
    const own = method.requires
    return {
      ...method,
      requires:
        typeof own === 'function'
          ? (params: never) => [...own(params), feature]
          : [...(own ?? []), feature]
    }
  })
}
