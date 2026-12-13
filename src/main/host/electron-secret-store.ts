import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, safeStorage } from 'electron'
import { guardedSafeStorage, safeStorageWithheldReason } from './safe-storage-availability'
import type { SecretSealing, SecretStore } from '../../shared/secure-storage/secret-store'
import { readKeychainPassword } from '../macos-keychain/generic-password'
import {
  deriveKnotportdSealingKey,
  isKnotportdSealedSecret,
  KNOTPORTD_MASTER_KEY_BYTES,
  knotportdSealingKeyCheck,
  knotportdSecretStateFileName,
  openKnotportdSecret
} from '../knotportd/credentials/knotportd-secret-sealing'

export const KNOTPORT_VAULT_MASTER_KEY_SERVICE = 'Knotport Vault Master Key'
export const KNOTPORT_VAULT_MASTER_KEY_ACCOUNT = 'Knotport'

export type ElectronSecretStoreV2Options = {
  /** Direct 32-byte Vault Master Key from OS Keychain (Tauri / knotport-secrets). */
  vaultMasterKey?: Buffer | null
  /** Optional host binding used to derive a host-bound v2 key alongside the direct Vault Master Key. */
  hostBinding?: string | null
  /** Pre-loaded host-bound 32-byte sealing keys (e.g., knotportd host-file key). */
  hostBoundKeys?: readonly Buffer[]
  /** Optional synchronous resolver returning additional candidate 32-byte v2 keys. */
  resolveV2Keys?: () => readonly Buffer[]
  /** Optional async keychain reader for `loadVaultMasterKeyFromKeychain()`; defaults to macOS Keychain. */
  readKeychainSecret?: (service: string, account: string) => Promise<string | null>
  vaultService?: string
  vaultAccount?: string
}

function cloneValidKey(candidate: Buffer | null | undefined): Buffer | null {
  if (!candidate || candidate.length !== KNOTPORTD_MASTER_KEY_BYTES) {
    return null
  }
  return Buffer.from(candidate)
}

function decodeBase64Key(encoded: string): Buffer | null {
  const decoded = Buffer.from(encoded.trim(), 'base64')
  return decoded.length === KNOTPORTD_MASTER_KEY_BYTES ? decoded : null
}

function parseHostFileKeyRecord(
  raw: string
): { key: string; hostBound: boolean; check: string } | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null
  }
  const record: Record<string, unknown> = { ...parsed }
  if (
    record.version !== 1 ||
    record.backend !== 'host-file' ||
    typeof record.key !== 'string' ||
    typeof record.hostBound !== 'boolean' ||
    typeof record.check !== 'string'
  ) {
    return null
  }
  return { key: record.key, hostBound: record.hostBound, check: record.check }
}

export class ElectronSecretStore implements SecretStore {
  private vaultMasterKey: Buffer | null = null
  private hostBinding: string | null = null
  private hostBoundKeys: Buffer[] = []
  private readonly resolveV2Keys: (() => readonly Buffer[]) | undefined
  private readonly readKeychainSecret: (service: string, account: string) => Promise<string | null>
  private readonly vaultService: string
  private readonly vaultAccount: string

  constructor(options: ElectronSecretStoreV2Options = {}) {
    this.vaultMasterKey = cloneValidKey(options.vaultMasterKey)
    this.hostBinding = options.hostBinding ?? null
    if (options.hostBoundKeys) {
      this.setHostBoundKeys(options.hostBoundKeys)
    }
    this.resolveV2Keys = options.resolveV2Keys
    this.readKeychainSecret = options.readKeychainSecret ?? readKeychainPassword
    this.vaultService = options.vaultService ?? KNOTPORT_VAULT_MASTER_KEY_SERVICE
    this.vaultAccount = options.vaultAccount ?? KNOTPORT_VAULT_MASTER_KEY_ACCOUNT
  }

  isEncryptionAvailable(): boolean {
    return guardedSafeStorage.isEncryptionAvailable()
  }

  encryptString(plainText: string): Buffer {
    return guardedSafeStorage.encryptString(plainText)
  }

  readonly encryptStringAsync =
    process.platform === 'darwin' ? guardedSafeStorage.encryptStringAsync : undefined

  decryptString(cipher: Buffer): string {
    if (isKnotportdSealedSecret(cipher)) {
      return this.decryptV2Envelope(cipher)
    }
    return guardedSafeStorage.decryptString(cipher)
  }

  readonly decryptElectronStringAsync =
    process.platform === 'darwin'
      ? async (cipher: Buffer): Promise<string> =>
          isKnotportdSealedSecret(cipher)
            ? this.decryptV2Envelope(cipher)
            : guardedSafeStorage.decryptStringAsync(cipher)
      : undefined

  /** Updates the in-memory direct 32-byte Vault Master Key used for v2 AES-256-GCM reads. */
  setVaultMasterKey(key: Buffer | null, hostBinding?: string | null): void {
    if (this.vaultMasterKey) {
      this.vaultMasterKey.fill(0)
    }
    this.vaultMasterKey = cloneValidKey(key)
    if (hostBinding !== undefined) {
      this.hostBinding = hostBinding
    }
  }

  /** Replaces cached host-bound 32-byte v2 keys (zeroing prior copies). */
  setHostBoundKeys(keys: readonly Buffer[]): void {
    for (const existing of this.hostBoundKeys) {
      existing.fill(0)
    }
    this.hostBoundKeys = []
    for (const candidate of keys) {
      const cloned = cloneValidKey(candidate)
      if (cloned) {
        this.hostBoundKeys.push(cloned)
      }
    }
  }

  /** Zeroes and clears all cached v2 decryption keys. */
  clearV2DecryptionKeys(): void {
    if (this.vaultMasterKey) {
      this.vaultMasterKey.fill(0)
      this.vaultMasterKey = null
    }
    for (const existing of this.hostBoundKeys) {
      existing.fill(0)
    }
    this.hostBoundKeys = []
  }

  /** Asynchronously loads the Tauri Vault Master Key from Keychain without blocking Electron main. */
  async loadVaultMasterKeyFromKeychain(): Promise<boolean> {
    try {
      const encoded = await this.readKeychainSecret(this.vaultService, this.vaultAccount)
      if (!encoded) {
        return false
      }
      const decoded = decodeBase64Key(encoded)
      if (!decoded) {
        return false
      }
      this.setVaultMasterKey(decoded)
      decoded.fill(0)
      return true
    } catch {
      return false
    }
  }

  /** Asynchronously loads a host-bound knotportd key record so Electron can read daemon-sealed blobs. */
  async loadKnotportdHostKey(options: {
    keyDir: string
    machineId?: string | null
  }): Promise<boolean> {
    const machineId = options.machineId ?? null
    const statePath = join(options.keyDir, knotportdSecretStateFileName(machineId))
    let raw: string
    try {
      raw = await readFile(statePath, 'utf8')
    } catch {
      return false
    }
    const stored = parseHostFileKeyRecord(raw)
    if (!stored) {
      return false
    }
    const master = decodeBase64Key(stored.key)
    if (!master) {
      return false
    }
    const binding = stored.hostBound ? machineId : ''
    if (binding === null) {
      master.fill(0)
      return false
    }
    const derived = deriveKnotportdSealingKey(master, binding)
    master.fill(0)
    if (knotportdSealingKeyCheck(derived) !== stored.check) {
      derived.fill(0)
      return false
    }
    if (!this.hostBoundKeys.some((existing) => existing.equals(derived))) {
      this.hostBoundKeys.push(derived)
    } else {
      derived.fill(0)
    }
    return true
  }

  private decryptV2Envelope(cipher: Buffer): string {
    const ephemeralKeys: Buffer[] = []
    const candidates: Buffer[] = []
    if (this.vaultMasterKey) {
      candidates.push(this.vaultMasterKey)
      if (this.hostBinding !== null) {
        const derived = deriveKnotportdSealingKey(this.vaultMasterKey, this.hostBinding)
        ephemeralKeys.push(derived)
        candidates.push(derived)
      }
    }
    for (const key of this.hostBoundKeys) {
      candidates.push(key)
    }
    if (this.resolveV2Keys) {
      for (const candidate of this.resolveV2Keys()) {
        if (candidate.length === KNOTPORTD_MASTER_KEY_BYTES) {
          candidates.push(candidate)
        }
      }
    }
    try {
      for (const key of candidates) {
        try {
          return openKnotportdSecret(key, cipher)
        } catch {
          // Try the next candidate key without leaking key or plaintext details.
        }
      }
      throw new Error('knotport_v2_secret_decrypt_failed')
    } finally {
      for (const ephemeral of ephemeralKeys) {
        ephemeral.fill(0)
      }
    }
  }

  describeProtectionGap(): string | null {
    return assessSecretProtection().gap
  }

  mockKeychain(): boolean {
    // Chromium's own switch table: every form it accepts (-, --, =value) is the one its keychain reads.
    return app.commandLine.hasSwitch('use-mock-keychain')
  }

  describeSealing(): SecretSealing {
    const gap = this.describeProtectionGap()
    // Withheld, unavailable and basic_text all leave secrets readable without the OS keychain.
    return gap === null ? { kind: 'os-keychain' } : { kind: 'none', reason: gap }
  }
}

/** `os`: sealed by the OS keyring; `obfuscated`: Linux basic_text built-in key; `unavailable`: no sealing. */
export type SecretProtectionLevel = 'os' | 'obfuscated' | 'unavailable'

export type SecretProtectionAssessment = {
  level: SecretProtectionLevel
  /** Null when protected; otherwise a user-facing remediation message. */
  gap: string | null
}

export function assessSecretProtection(): SecretProtectionAssessment {
  const withheld = safeStorageWithheldReason()
  if (withheld !== null) {
    return {
      level: 'unavailable',
      gap: `The OS keychain is unavailable for this run (${withheld}), so secrets are stored unencrypted. Start knotport serve from a logged-in desktop session, or unlock the login keychain, to seal them.`
    }
  }
  // Availability probes the keyring; backend reads below do not.
  if (!guardedSafeStorage.isEncryptionAvailable()) {
    // Remediation differs by platform.
    if (process.platform !== 'linux') {
      return {
        level: 'unavailable',
        gap: 'The OS keychain is unavailable, so secrets are stored unencrypted.'
      }
    }
    return {
      level: 'unavailable',
      gap:
        readLinuxBackend() === 'basic_text'
          ? // Chromium may leave an installed secret service unselected on unrecognized tiling desktops.
            `Knotport could not tell which keyring service this desktop uses${describeDesktop()}, so secrets are stored unencrypted — even if a secret service is already running. Start Knotport with --password-store=gnome-libsecret (or --password-store=kwallet6 on KDE) to name one.`
          : 'The OS keyring is unavailable, so secrets are stored unencrypted. Install and unlock gnome-keyring or kwallet to seal them.'
    }
  }
  // basic_text uses a built-in password: report the gap without stranding credentials by disabling sealing.
  return readLinuxBackend() === 'basic_text'
    ? {
        level: 'obfuscated',
        gap: 'Secrets are obfuscated with a built-in key, not protected by the OS keyring. Install and unlock gnome-keyring or kwallet, then restart Knotport, to seal them properly.'
      }
    : { level: 'os', gap: null }
}

function describeDesktop(): string {
  const desktop = process.env.XDG_CURRENT_DESKTOP?.trim()
  return desktop ? ` (XDG_CURRENT_DESKTOP=${desktop})` : ''
}

// Electron omits getSelectedStorageBackend at runtime outside Linux despite its type declaration.
function readLinuxBackend(): string | null {
  if (process.platform !== 'linux') {
    return null
  }
  const probe = (safeStorage as Partial<typeof safeStorage>).getSelectedStorageBackend
  if (typeof probe !== 'function') {
    return null
  }
  try {
    return probe.call(safeStorage)
  } catch {
    return null
  }
}
