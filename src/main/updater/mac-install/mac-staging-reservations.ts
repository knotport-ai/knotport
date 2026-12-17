// MacUpdater serves each verified ZIP from a loopback HTTP server. Squirrel reports
// the ZIP URL on completion, but its error event carries no request identity.
function proxyOrigin(value: string | undefined): string | null {
  if (!value) {
    return null
  }
  const url = URL.parse(value)
  return url?.protocol === 'http:' && url.hostname === '127.0.0.1' && url.port ? url.origin : null
}

export class MacStagingReservations {
  private active: { version: string; origin: string | null } | null = null
  private readonly unresolved = new Set<string | null>()

  begin(version: string, feed: string | undefined): void {
    this.active = { version, origin: proxyOrigin(feed) }
  }

  rejectRetry(): void {
    // A rejected retry cannot settle the first request. Keep its origin isolated
    // across downloads until process restart, even if the OS reuses the port.
    this.unresolved.add(this.active?.origin ?? null)
    this.active = null
  }

  accepts(
    version: string,
    releaseName: string | undefined,
    updateURL: string | undefined
  ): boolean {
    const active = this.active
    if (active && active.version !== version) {
      return false
    }
    if (
      releaseName &&
      /^v?\d+\.\d+\.\d+$/.test(releaseName) &&
      releaseName.replace(/^v/, '') !== version
    ) {
      return false
    }
    if (!this.unresolved.size && (!active?.origin || !updateURL)) {
      return true
    }
    // An untagged completion cannot drain an earlier wait. Nor can a matching
    // version alone identify the correct ZIP after a retry of the same version.
    return Boolean(
      active?.origin &&
      !this.unresolved.has(null) &&
      !this.unresolved.has(active.origin) &&
      proxyOrigin(updateURL) === active.origin &&
      updateURL &&
      URL.parse(updateURL)?.pathname.endsWith('.zip')
    )
  }
}
