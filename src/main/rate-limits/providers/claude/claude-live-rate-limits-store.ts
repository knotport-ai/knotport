import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  getAppEnvironment,
  hasAppEnvironment
} from '../../../../shared/app-lifecycle/app-environment'
import type {
  ClaudeLastReading,
  RateLimitWindow
} from '../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { AtomicSnapshotWriter } from '../../../persistence/atomic-snapshot-writer'
import { normalizeClaudeConfigDir } from '../../service/service-types'

const FILE_NAME = 'claude-live-rate-limits.json'
const SCHEMA_VERSION = 1
const MAX_STORED_CONFIG_DIRS = 32

// Earlier v1 files only timestamped the whole entry.
type StoredWindow = RateLimitWindow & { observedAt?: number }

export type PersistedClaudeLiveRateLimitEntry = {
  configDir: string
  session: StoredWindow | null
  weekly: StoredWindow | null
  updatedAt: number
  planType?: string | null
  /** Opaque non-secret hash of the folder's signed-in account, preventing cross-account reuse on restart. */
  accountScope?: string | null
}

type PersistedClaudeLiveRateLimitsFile = {
  version: number
  entries: Record<string, PersistedClaudeLiveRateLimitEntry>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseWindow(value: unknown): StoredWindow | null {
  if (!isRecord(value)) {
    return null
  }
  const { usedPercent, windowMinutes, resetsAt, resetDescription } = value
  if (
    typeof usedPercent !== 'number' ||
    !Number.isFinite(usedPercent) ||
    usedPercent < 0 ||
    usedPercent > 100
  ) {
    return null
  }
  if (typeof windowMinutes !== 'number' || !Number.isFinite(windowMinutes) || windowMinutes <= 0) {
    return null
  }
  if (
    resetsAt !== null &&
    (typeof resetsAt !== 'number' || !Number.isFinite(new Date(resetsAt).getTime()))
  ) {
    return null
  }
  if (resetDescription !== null && typeof resetDescription !== 'string') {
    return null
  }
  const observedAt = value.observedAt
  return {
    usedPercent,
    windowMinutes,
    resetsAt,
    resetDescription,
    ...(typeof observedAt === 'number' &&
    Number.isFinite(new Date(observedAt).getTime()) &&
    observedAt > 0
      ? { observedAt }
      : {})
  }
}

function storedWindow(
  window: RateLimitWindow | null,
  reading: ClaudeLastReading['session'],
  windowMinutes: number
): StoredWindow | null {
  if (!reading) {
    return window
  }
  return { ...reading, windowMinutes, resetDescription: window?.resetDescription ?? null }
}

function parseEntry(rawKey: string, value: unknown): PersistedClaudeLiveRateLimitEntry | null {
  if (!isRecord(value)) {
    return null
  }
  const configDir = normalizeClaudeConfigDir(
    typeof value.configDir === 'string' ? value.configDir : rawKey
  )
  if (!configDir) {
    return null
  }
  const session = parseWindow(value.session)
  const weekly = parseWindow(value.weekly)
  if (!session && !weekly) {
    return null
  }
  const { updatedAt, planType, accountScope } = value
  if (
    typeof updatedAt !== 'number' ||
    !Number.isFinite(new Date(updatedAt).getTime()) ||
    updatedAt <= 0
  ) {
    return null
  }
  if (planType !== undefined && planType !== null && typeof planType !== 'string') {
    return null
  }
  if (accountScope !== undefined && accountScope !== null && typeof accountScope !== 'string') {
    return null
  }
  return {
    configDir,
    session,
    weekly,
    updatedAt,
    ...(planType !== undefined ? { planType } : {}),
    ...(accountScope !== undefined ? { accountScope } : {})
  }
}

function parseStoreFile(raw: string): Map<string, PersistedClaudeLiveRateLimitEntry> {
  const result = new Map<string, PersistedClaudeLiveRateLimitEntry>()
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return result
  }
  if (!isRecord(parsed) || parsed.version !== SCHEMA_VERSION || !isRecord(parsed.entries)) {
    return result
  }
  for (const [key, value] of Object.entries(parsed.entries)) {
    const entry = parseEntry(key, value)
    if (entry) {
      result.set(entry.configDir, entry)
    }
  }
  return result
}

function resolveDefaultFilePath(): string | null {
  if (!hasAppEnvironment()) {
    return null
  }
  try {
    return join(getAppEnvironment().getPath('userData'), FILE_NAME)
  } catch {
    return null
  }
}

/**
 * Local-only persistence for official Claude Code statusLine 5h/7d quota readings.
 * Stores only non-secret quota percentages, reset timestamps, updatedAt, optional planType, and configDir.
 */
export class ClaudeLiveRateLimitsStore {
  private filePathOverride: string | null | undefined
  private entries = new Map<string, PersistedClaudeLiveRateLimitEntry>()
  private dirtyKeys = new Set<string>()
  private loadedPath: string | null = null
  private loadPromise: Promise<void> | null = null
  private pendingPersist: Promise<void> = Promise.resolve()
  private writerPath: string | null = null
  private writer: AtomicSnapshotWriter | null = null

  constructor(filePath?: string | null) {
    this.filePathOverride = filePath
  }

  setFilePath(filePath: string | null): void {
    this.filePathOverride = filePath
    this.entries.clear()
    this.dirtyKeys.clear()
    this.loadedPath = null
    this.loadPromise = null
    this.pendingPersist = Promise.resolve()
    this.writerPath = null
    this.writer = null
  }

  hasBackingFile(): boolean {
    return this.resolveFilePath() !== null
  }

  async read(
    configDir: string,
    expectedAccountScope?: string | null
  ): Promise<PersistedClaudeLiveRateLimitEntry | null> {
    const key = normalizeClaudeConfigDir(configDir)
    if (!key) {
      return null
    }
    await this.ensureLoaded()
    const entry = this.entries.get(key) ?? null
    if (!entry) {
      return null
    }
    if ((entry.accountScope ?? null) !== (expectedAccountScope ?? null)) {
      return null
    }
    return entry
  }

  record(entry: PersistedClaudeLiveRateLimitEntry, history?: ClaudeLastReading): Promise<void> {
    const key = normalizeClaudeConfigDir(entry.configDir)
    if (!key || (!entry.session && !entry.weekly)) {
      return Promise.resolve()
    }
    const sanitized: PersistedClaudeLiveRateLimitEntry = {
      configDir: key,
      session: storedWindow(entry.session, history?.session, 300),
      weekly: storedWindow(entry.weekly, history?.weekly, 10080),
      updatedAt: entry.updatedAt,
      ...(entry.planType !== undefined ? { planType: entry.planType } : {}),
      ...(entry.accountScope ? { accountScope: entry.accountScope } : {})
    }
    this.entries.set(key, sanitized)
    this.dirtyKeys.add(key)
    if (!this.hasBackingFile()) {
      return Promise.resolve()
    }
    const write = this.persistAsync()
    this.pendingPersist = write.catch(() => {})
    return write
  }

  async flush(): Promise<void> {
    await this.loadPromise?.catch(() => {})
    await this.pendingPersist
    await this.writer?.waitForPendingWrite().catch(() => {})
  }

  private resolveFilePath(): string | null {
    return this.filePathOverride !== undefined ? this.filePathOverride : resolveDefaultFilePath()
  }

  private ensureLoaded(): Promise<void> {
    const filePath = this.resolveFilePath()
    if (!filePath) {
      return Promise.resolve()
    }
    if (this.loadedPath === filePath && this.loadPromise) {
      return this.loadPromise
    }
    this.loadedPath = filePath
    this.loadPromise = readFile(filePath, 'utf-8')
      .then((raw) => {
        if (this.loadedPath !== filePath) {
          return
        }
        const diskEntries = parseStoreFile(raw)
        for (const [key, diskEntry] of diskEntries) {
          const existing = this.entries.get(key)
          if (!this.dirtyKeys.has(key) && (!existing || diskEntry.updatedAt > existing.updatedAt)) {
            this.entries.set(key, diskEntry)
          }
        }
      })
      .catch(() => {
        // Missing or unreadable cache starts fresh without blocking startup.
      })
    return this.loadPromise
  }

  private async persistAsync(): Promise<void> {
    await this.ensureLoaded()
    const filePath = this.resolveFilePath()
    if (!filePath) {
      return
    }
    if (!this.writer || this.writerPath !== filePath) {
      this.writerPath = filePath
      this.writer = new AtomicSnapshotWriter(() => filePath, {
        fileMode: 0o600,
        directoryMode: 0o700,
        skipUnchanged: true
      })
    }
    await this.writer.write(() => this.serialize())
  }

  private serialize(): string {
    // Keep one observation per window, even when a different profile writes after reset.
    const bounded = [...this.entries.values()]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_STORED_CONFIG_DIRS)
    const payload: PersistedClaudeLiveRateLimitsFile = {
      version: SCHEMA_VERSION,
      entries: Object.fromEntries(bounded.map((entry) => [entry.configDir, entry]))
    }
    return `${JSON.stringify(payload, null, 2)}\n`
  }
}
