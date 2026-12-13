// Persistent Tailnet-Lock local pinned Owner Device Key Authority (`owner-device-authority.json`).
// Stores per-account pinned Ed25519 keys with 0o600 permissions, auto-pins this desktop's signing
// key on initialization, and enforces immediate fail-closed key revocation.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { getAppEnvironment, hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { OwnerCommandVerificationError, parseEd25519PublicKey } from './owner-command-crypto'
import { desktopOwnerCommandSigner } from './owner-command-signer'
import {
  normalizeAuthorityDevices,
  writeAtomicPrivateFileAsync,
  type OwnerDeviceAuthorityRecord
} from './owner-command-signer-storage'

export type { OwnerDeviceAuthorityRecord } from './owner-command-signer-storage'
export const OWNER_DEVICE_AUTHORITY_FILENAME = 'owner-device-authority.json'

export type AccountOwnerDeviceAuthority = {
  accountId: string
  pinnedDevices: OwnerDeviceAuthorityRecord[]
}
export type LocalSigningDeviceIdentity = { deviceId: string; ed25519Pub: string; label?: string }
export type PinOwnerDeviceKeyInput = {
  accountId: string
  deviceId: string
  ed25519Pub: string
  label?: string
  pinnedByDeviceId?: string
}
export type OwnerDeviceAuthorityStoreOptions = {
  filePath?: string | null
  nowUnixSecs?: () => number
  localDevice?: LocalSigningDeviceIdentity | (() => LocalSigningDeviceIdentity | null) | null
  initialAccountId?: string
  autoPinLocalDevice?: boolean
}

type PersistedAuthorityFile = { version: 1; accounts: Record<string, AccountOwnerDeviceAuthority> }

const cloneRecord = (r: OwnerDeviceAuthorityRecord): OwnerDeviceAuthorityRecord => ({
  deviceId: r.deviceId,
  ed25519Pub: r.ed25519Pub,
  label: r.label,
  pinnedAt: r.pinnedAt,
  pinnedByDeviceId: r.pinnedByDeviceId,
  ...(r.revokedAt !== undefined ? { revokedAt: r.revokedAt } : {})
})

export class OwnerDeviceAuthorityStore {
  private readonly filePath: string | null
  private readonly nowUnixSecs: () => number
  private readonly localDeviceProvider: (() => LocalSigningDeviceIdentity | null) | null
  private readonly autoPinLocalDevice: boolean
  private accounts = new Map<string, Map<string, OwnerDeviceAuthorityRecord>>()
  private pendingWrite: Promise<void> = Promise.resolve()

  constructor(options: OwnerDeviceAuthorityStoreOptions = {}) {
    this.filePath = options.filePath ?? null
    this.nowUnixSecs = options.nowUnixSecs ?? (() => Math.floor(Date.now() / 1000))
    this.autoPinLocalDevice = options.autoPinLocalDevice !== false
    this.localDeviceProvider =
      typeof options.localDevice === 'function'
        ? options.localDevice
        : options.localDevice
          ? () => options.localDevice as LocalSigningDeviceIdentity
          : null
    this.load()
    if (this.autoPinLocalDevice && options.initialAccountId?.trim()) {
      this.ensureLocalDevicePinned(options.initialAccountId)
    }
  }

  getFilePath(): string | null {
    return this.filePath
  }

  ensureLocalDevicePinned(accountId: string): OwnerDeviceAuthorityRecord | null {
    const acct = accountId.trim()
    if (!acct || !this.autoPinLocalDevice || !this.localDeviceProvider) {
      return null
    }
    let local: LocalSigningDeviceIdentity | null = null
    try {
      local = this.localDeviceProvider()
    } catch {
      return null
    }
    if (!local?.deviceId.trim() || !local.ed25519Pub.trim()) {
      return null
    }
    const existing = this.accounts.get(acct)?.get(local.deviceId.trim())
    if (existing) {
      return cloneRecord(existing)
    }
    return this.pinOwnerDeviceKey({
      accountId: acct,
      deviceId: local.deviceId,
      ed25519Pub: local.ed25519Pub,
      label: local.label ?? 'This desktop',
      pinnedByDeviceId: local.deviceId
    })
  }

  pinOwnerDeviceKey(input: PinOwnerDeviceKeyInput): OwnerDeviceAuthorityRecord {
    const accountId = input.accountId.trim()
    const deviceId = input.deviceId.trim()
    const ed25519Pub = input.ed25519Pub.trim()
    if (!accountId || !deviceId || !ed25519Pub) {
      throw new OwnerCommandVerificationError(
        'missing_fields',
        'accountId, deviceId, and ed25519Pub must be non-empty'
      )
    }
    parseEd25519PublicKey(ed25519Pub)
    let localId: string | null = null
    try {
      localId = this.localDeviceProvider?.()?.deviceId.trim() || null
    } catch {
      localId = null
    }
    const record: OwnerDeviceAuthorityRecord = {
      deviceId,
      ed25519Pub,
      label: input.label?.trim() || deviceId,
      pinnedAt: this.nowUnixSecs(),
      pinnedByDeviceId: input.pinnedByDeviceId?.trim() || localId || deviceId
    }
    const accountMap = this.accounts.get(accountId) ?? new Map<string, OwnerDeviceAuthorityRecord>()
    accountMap.set(deviceId, record)
    this.accounts.set(accountId, accountMap)
    this.save()
    return cloneRecord(record)
  }

  revokeOwnerDeviceKey(deviceId: string, accountId?: string): OwnerDeviceAuthorityRecord | null {
    const dev = deviceId.trim()
    if (!dev) {
      return null
    }
    const now = this.nowUnixSecs()
    let updated: OwnerDeviceAuthorityRecord | null = null
    for (const acct of accountId?.trim() ? [accountId.trim()] : [...this.accounts.keys()]) {
      const accountMap = this.accounts.get(acct)
      const existing = accountMap?.get(dev)
      if (existing) {
        updated = { ...existing, revokedAt: existing.revokedAt ?? now }
        accountMap!.set(dev, updated)
      }
    }
    if (updated) {
      this.save()
      return cloneRecord(updated)
    }
    return null
  }

  listPinnedOwnerDevices(accountId?: string): OwnerDeviceAuthorityRecord[] {
    const acct = accountId?.trim()
    if (acct) {
      if (this.autoPinLocalDevice) {
        this.ensureLocalDevicePinned(acct)
      }
      return [...(this.accounts.get(acct)?.values() ?? [])].map(cloneRecord)
    }
    return [...this.accounts.values()].flatMap((entries) => [...entries.values()].map(cloneRecord))
  }

  getAccountAuthority(accountId: string): AccountOwnerDeviceAuthority {
    const acct = accountId.trim()
    return { accountId: acct, pinnedDevices: this.listPinnedOwnerDevices(acct) }
  }

  getDeviceRecord(accountId: string, deviceId: string): OwnerDeviceAuthorityRecord | null {
    const acct = accountId.trim()
    const dev = deviceId.trim()
    if (!acct || !dev) {
      return null
    }
    if (this.autoPinLocalDevice) {
      this.ensureLocalDevicePinned(acct)
    }
    const record = this.accounts.get(acct)?.get(dev)
    return record ? cloneRecord(record) : null
  }

  getActivePinnedKey(accountId: string, deviceId: string): OwnerDeviceAuthorityRecord | null {
    const record = this.getDeviceRecord(accountId, deviceId)
    return record && record.revokedAt === undefined ? record : null
  }

  getActivePinnedKeys(accountId?: string): Record<string, string> {
    const out: Record<string, string> = {}
    for (const record of this.listPinnedOwnerDevices(accountId)) {
      if (record.revokedAt === undefined) {
        out[record.deviceId] = record.ed25519Pub
      }
    }
    return out
  }

  reload(): void {
    this.accounts.clear()
    this.load()
  }

  flush(): Promise<void> {
    return this.pendingWrite
  }

  private load(): void {
    if (!this.filePath) {
      return
    }
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<
        PersistedAuthorityFile & AccountOwnerDeviceAuthority
      >
      if (parsed.accounts && typeof parsed.accounts === 'object') {
        for (const [key, data] of Object.entries(parsed.accounts)) {
          const acct = (data?.accountId || key).trim()
          if (acct) {
            this.accounts.set(
              acct,
              new Map(normalizeAuthorityDevices(data?.pinnedDevices).map((d) => [d.deviceId, d]))
            )
          }
        }
      } else if (typeof parsed.accountId === 'string' && parsed.accountId.trim()) {
        const acct = parsed.accountId.trim()
        this.accounts.set(
          acct,
          new Map(normalizeAuthorityDevices(parsed.pinnedDevices).map((d) => [d.deviceId, d]))
        )
      }
    } catch {
      // Missing or malformed file starts empty; owner re-pins device keys explicitly.
    }
  }

  private save(): void {
    if (!this.filePath) {
      return
    }
    const accounts: Record<string, AccountOwnerDeviceAuthority> = {}
    for (const [accountId, entries] of this.accounts.entries()) {
      accounts[accountId] = { accountId, pinnedDevices: [...entries.values()].map(cloneRecord) }
    }
    this.pendingWrite = writeAtomicPrivateFileAsync(
      this.filePath,
      `${JSON.stringify({ version: 1, accounts }, null, 2)}\n`
    ).catch((error) => {
      console.warn('[security] Failed to persist owner device authority:', error)
    })
  }
}

let testOverrideStore: OwnerDeviceAuthorityStore | null = null
let cachedDesktopStore: OwnerDeviceAuthorityStore | null = null
let cachedDesktopStorePath: string | null = null

export const resolveDesktopOwnerDeviceAuthorityPath = (): string | null =>
  hasAppEnvironment()
    ? join(getAppEnvironment().getPath('userData'), OWNER_DEVICE_AUTHORITY_FILENAME)
    : null

export function getDesktopOwnerDeviceAuthorityStore(): OwnerDeviceAuthorityStore {
  if (testOverrideStore) {
    return testOverrideStore
  }
  const targetPath = resolveDesktopOwnerDeviceAuthorityPath()
  if (!cachedDesktopStore || cachedDesktopStorePath !== targetPath) {
    cachedDesktopStorePath = targetPath
    cachedDesktopStore = new OwnerDeviceAuthorityStore({
      filePath: targetPath,
      // Only touch ~/.knotport when running inside an initialized host AppEnvironment.
      localDevice: targetPath
        ? () => {
            const info = desktopOwnerCommandSigner.getOrCreateDeviceSigningKeyInfo()
            return { deviceId: info.deviceId, ed25519Pub: info.publicKey, label: 'This desktop' }
          }
        : null
    })
  }
  return cachedDesktopStore
}

export function _setDesktopOwnerDeviceAuthorityStoreForTests(
  store: OwnerDeviceAuthorityStore | null
): void {
  testOverrideStore = store
  if (!store) {
    cachedDesktopStore = null
    cachedDesktopStorePath = null
  }
}

export const pinOwnerDeviceKey = (input: PinOwnerDeviceKeyInput): OwnerDeviceAuthorityRecord =>
  getDesktopOwnerDeviceAuthorityStore().pinOwnerDeviceKey(input)
export const revokeOwnerDeviceKey = (
  deviceId: string,
  accountId?: string
): OwnerDeviceAuthorityRecord | null =>
  getDesktopOwnerDeviceAuthorityStore().revokeOwnerDeviceKey(deviceId, accountId)
export const listPinnedOwnerDevices = (accountId?: string): OwnerDeviceAuthorityRecord[] =>
  getDesktopOwnerDeviceAuthorityStore().listPinnedOwnerDevices(accountId)
export const getActivePinnedKeys = (accountId?: string): Record<string, string> =>
  getDesktopOwnerDeviceAuthorityStore().getActivePinnedKeys(accountId)
