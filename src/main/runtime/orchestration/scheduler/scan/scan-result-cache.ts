import type { ScheduleScan } from '../../../../../shared/orchestration/scheduler'

type CachedScan = { model: string; scans: Map<string, ScheduleScan> }

/**
 * Successful scans by request fingerprint, least recently stored first. A batch identical to one
 * already answered reuses the answer instead of launching another quadrant-scan session.
 */
export class ScanResultCache {
  private readonly entries = new Map<string, CachedScan>()

  constructor(private readonly limit = 32) {}

  get(fingerprint: string): CachedScan | undefined {
    return this.entries.get(fingerprint)
  }

  set(fingerprint: string, model: string, scans: Map<string, ScheduleScan>) {
    this.entries.delete(fingerprint)
    this.entries.set(fingerprint, { model, scans })
    for (const key of this.entries.keys()) {
      if (this.entries.size <= this.limit) {
        break
      }
      this.entries.delete(key)
    }
  }

  clear() {
    this.entries.clear()
  }
}
