import { mkdir, readFile, readdir, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { ContextConnectorId } from '../../shared/context-adapters/types'
import { inCredentialFileOrder } from '../credentials/credential-file-io'
import { writeCredentialFileAtomic } from '../credentials/integration-credential-file'
import {
  ContextVaultCredentialRecordSchema,
  ContextVaultEncryptionUnavailableError,
  ENCRYPTED_EXT,
  parsePlaintextFallbackEnvelope,
  PLAINTEXT_FALLBACK_EXT,
  PLAINTEXT_FALLBACK_FORMAT,
  resolveVaultCipher,
  sealVaultText,
  toPublicVaultAccountSummary,
  unsealVaultEncryptedText,
  type ContextVaultAccountSummary,
  type ContextVaultCipher,
  type ContextVaultCredentialRecord
} from './context-vault-crypto'

export {
  ContextVaultEncryptionUnavailableError,
  toPublicVaultAccountSummary,
  type ContextVaultAccountSummary,
  type ContextVaultCipher,
  type ContextVaultCredentialRecord
} from './context-vault-crypto'

export type ContextVaultOptions = {
  rootDir?: string
  cipher?: ContextVaultCipher | null
  /** Explicit opt-in for tests/dev without OS keyring. Never defaults to true; writes `.plain.json` instead of `.enc`. */
  allowPlaintextFallback?: boolean
}

function defaultVaultRootDir(): string {
  return join(homedir(), '.knotport', 'context-vault')
}

function encodeKeySegment(value: string): string {
  return Buffer.from(value.toLowerCase(), 'utf-8').toString('base64url')
}

/**
 * Primary-node encrypted credential vault. Credentials stay on the primary node;
 * remote/paired nodes query context via RPC proxy without replicating tokens.
 */
export class ContextVault {
  private readonly rootDir: string
  private readonly explicitCipher: ContextVaultCipher | null | undefined
  private readonly allowPlaintextFallback: boolean

  constructor(options: ContextVaultOptions = {}) {
    this.rootDir = options.rootDir ?? defaultVaultRootDir()
    this.explicitCipher = options.cipher
    this.allowPlaintextFallback = options.allowPlaintextFallback === true
  }

  private recordPath(connectorId: ContextConnectorId, accountId: string): string {
    return join(
      this.rootDir,
      encodeKeySegment(String(connectorId)),
      `${encodeKeySegment(accountId)}${ENCRYPTED_EXT}`
    )
  }

  private plaintextRecordPath(connectorId: ContextConnectorId, accountId: string): string {
    return join(
      this.rootDir,
      encodeKeySegment(String(connectorId)),
      `${encodeKeySegment(accountId)}${PLAINTEXT_FALLBACK_EXT}`
    )
  }

  async saveCredential(record: ContextVaultCredentialRecord): Promise<void> {
    const encryptedPath = this.recordPath(record.connectorId, record.accountId)
    const plaintextPath = this.plaintextRecordPath(record.connectorId, record.accountId)
    const connectorDir = join(this.rootDir, encodeKeySegment(String(record.connectorId)))
    await inCredentialFileOrder(`${encryptedPath}.mutation`, async () => {
      const cipher = resolveVaultCipher(this.explicitCipher)
      if (cipher?.isEncryptionAvailable()) {
        const payload = sealVaultText(JSON.stringify(record), cipher)
        await mkdir(connectorDir, { recursive: true, mode: 0o700 })
        await writeCredentialFileAtomic(encryptedPath, payload)
        await unlink(plaintextPath).catch(() => undefined)
        return
      }
      if (!this.allowPlaintextFallback) {
        throw new ContextVaultEncryptionUnavailableError()
      }
      const envelope = Buffer.from(
        JSON.stringify({ format: PLAINTEXT_FALLBACK_FORMAT, record }),
        'utf-8'
      )
      await mkdir(connectorDir, { recursive: true, mode: 0o700 })
      await writeCredentialFileAtomic(plaintextPath, envelope)
    })
  }

  async getCredential(
    connectorId: ContextConnectorId,
    accountId: string
  ): Promise<ContextVaultCredentialRecord | null> {
    const encryptedPath = this.recordPath(connectorId, accountId)
    const plaintextPath = this.plaintextRecordPath(connectorId, accountId)
    return inCredentialFileOrder(`${encryptedPath}.mutation`, async () => {
      const encrypted = await this.readEncryptedRecordFile(encryptedPath)
      if (encrypted) {
        return encrypted
      }
      return this.allowPlaintextFallback ? this.readPlaintextRecordFile(plaintextPath) : null
    })
  }

  async removeCredential(connectorId: ContextConnectorId, accountId: string): Promise<void> {
    const encryptedPath = this.recordPath(connectorId, accountId)
    const plaintextPath = this.plaintextRecordPath(connectorId, accountId)
    await inCredentialFileOrder(`${encryptedPath}.mutation`, async () => {
      await unlink(encryptedPath).catch(() => undefined)
      await unlink(plaintextPath).catch(() => undefined)
    })
  }

  async listAccountsForConnector(
    connectorId: ContextConnectorId
  ): Promise<ContextVaultAccountSummary[]> {
    const connectorDir = join(this.rootDir, encodeKeySegment(String(connectorId)))
    let files: string[]
    try {
      files = await readdir(connectorDir)
    } catch {
      return []
    }
    const summaries = await this.readDirectorySummaries(connectorDir, files)
    return summaries.sort((a, b) => a.accountLabel.localeCompare(b.accountLabel))
  }

  async listAccounts(): Promise<ContextVaultAccountSummary[]> {
    let entries: string[]
    try {
      entries = await readdir(this.rootDir)
    } catch {
      return []
    }
    const summaries: ContextVaultAccountSummary[] = []
    for (const dirName of entries) {
      const dirPath = join(this.rootDir, dirName)
      let files: string[]
      try {
        files = await readdir(dirPath)
      } catch {
        continue
      }
      summaries.push(...(await this.readDirectorySummaries(dirPath, files)))
    }
    return summaries.sort(
      (a, b) =>
        String(a.connectorId).localeCompare(String(b.connectorId)) ||
        a.accountLabel.localeCompare(b.accountLabel)
    )
  }

  private async readDirectorySummaries(
    dirPath: string,
    files: readonly string[]
  ): Promise<ContextVaultAccountSummary[]> {
    const byAccount = new Map<string, ContextVaultAccountSummary>()
    for (const file of files) {
      if (!file.endsWith(ENCRYPTED_EXT)) {
        continue
      }
      const record = await this.readEncryptedRecordFile(join(dirPath, file))
      if (record) {
        byAccount.set(
          `${record.connectorId}:${record.accountId}`,
          toPublicVaultAccountSummary(record)
        )
      }
    }
    if (this.allowPlaintextFallback) {
      for (const file of files) {
        if (!file.endsWith(PLAINTEXT_FALLBACK_EXT)) {
          continue
        }
        const record = await this.readPlaintextRecordFile(join(dirPath, file))
        if (record) {
          const key = `${record.connectorId}:${record.accountId}`
          if (!byAccount.has(key)) {
            byAccount.set(key, toPublicVaultAccountSummary(record))
          }
        }
      }
    }
    return Array.from(byAccount.values())
  }

  private async readEncryptedRecordFile(
    filePath: string
  ): Promise<ContextVaultCredentialRecord | null> {
    let raw: Buffer
    try {
      raw = await readFile(filePath)
    } catch {
      return null
    }
    const text = unsealVaultEncryptedText(raw, resolveVaultCipher(this.explicitCipher))
    if (text === null) {
      return null
    }
    try {
      const parsed = ContextVaultCredentialRecordSchema.safeParse(JSON.parse(text))
      return parsed.success ? parsed.data : null
    } catch {
      return null
    }
  }

  private async readPlaintextRecordFile(
    filePath: string
  ): Promise<ContextVaultCredentialRecord | null> {
    let raw: Buffer
    try {
      raw = await readFile(filePath)
    } catch {
      return null
    }
    return parsePlaintextFallbackEnvelope(raw)
  }
}
