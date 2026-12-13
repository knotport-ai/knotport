// Remember failures only for this session so restarting retries once.
export type KnotportdUpdateFailureHost = { kind: 'ssh' | 'wsl'; id: string }

export type KnotportdUpdateFailure = { code: string; reason: string }

const failedThisLaunch = new Map<string, KnotportdUpdateFailure>()

function key(host: KnotportdUpdateFailureHost): string {
  return `${host.kind}:${host.id}`
}

export function recordKnotportdUpdateFailedThisLaunch(
  host: KnotportdUpdateFailureHost,
  failure: KnotportdUpdateFailure
): void {
  failedThisLaunch.set(key(host), failure)
}

export function knotportdUpdateFailureThisLaunch(
  host: KnotportdUpdateFailureHost
): KnotportdUpdateFailure | null {
  return failedThisLaunch.get(key(host)) ?? null
}

export function knotportdUpdateFailedThisLaunch(host: KnotportdUpdateFailureHost): boolean {
  return failedThisLaunch.has(key(host))
}

export function clearKnotportdUpdateFailedThisLaunch(host: KnotportdUpdateFailureHost): void {
  failedThisLaunch.delete(key(host))
}
