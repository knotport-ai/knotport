import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ResolvedAuth, StoredCredentials } from './types.js'

export const DEFAULT_SERVER_URL = 'https://api.knotport.com'
export const CREDENTIALS_FILENAME = 'credentials.json'

export type ConfigOptions = {
  configDir?: string
  env?: NodeJS.ProcessEnv
}

export function getConfigDir(options: ConfigOptions = {}): string {
  const env = options.env ?? process.env
  if (options.configDir) {
    return path.resolve(options.configDir)
  }
  const envDir = env.KNOTPORT_NETWORK_CONFIG_DIR?.trim()
  if (envDir) {
    return path.resolve(envDir)
  }
  return path.join(os.homedir(), '.knotport-network')
}

export function getCredentialsPath(options: ConfigOptions = {}): string {
  return path.join(getConfigDir(options), CREDENTIALS_FILENAME)
}

export function normalizeServerUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '')
}

export function resolveServerUrl(
  explicitUrl?: string,
  stored?: Pick<StoredCredentials, 'serverUrl'> | null,
  options: ConfigOptions = {}
): string {
  const env = options.env ?? process.env
  const candidate =
    explicitUrl?.trim() ||
    env.KNOTPORT_NETWORK_URL?.trim() ||
    stored?.serverUrl?.trim() ||
    DEFAULT_SERVER_URL
  return normalizeServerUrl(candidate)
}

export function assertSecureFilePermissions(filePath: string): void {
  if (process.platform === 'win32') {
    return
  }
  const stat = fs.statSync(filePath)
  const mode = stat.mode & 0o777
  if ((mode & 0o077) !== 0) {
    throw new Error(
      `Refusing to use credentials file with insecure permissions (${mode.toString(8)}): ${filePath}. Run: chmod 600 "${filePath}"`
    )
  }
}

export function saveCredentials(
  creds: Omit<StoredCredentials, 'savedAt'> & { savedAt?: string },
  options: ConfigOptions = {}
): string {
  const dir = getConfigDir(options)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (process.platform !== 'win32') {
    fs.chmodSync(dir, 0o700)
  }

  const targetPath = getCredentialsPath(options)
  const payload: StoredCredentials = {
    token: creds.token,
    serverUrl: normalizeServerUrl(creds.serverUrl),
    tokenId: creds.tokenId,
    tokenPrefix: creds.tokenPrefix,
    accountId: creds.accountId,
    scopes: creds.scopes,
    expiresAt: creds.expiresAt,
    savedAt: creds.savedAt ?? new Date().toISOString()
  }

  const tempPath = path.join(
    dir,
    `.${CREDENTIALS_FILENAME}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
  )

  const serialized = `${JSON.stringify(payload, null, 2)}\n`
  try {
    fs.writeFileSync(tempPath, serialized, { encoding: 'utf8', mode: 0o600 })
    if (process.platform !== 'win32') {
      fs.chmodSync(tempPath, 0o600)
    }
    fs.renameSync(tempPath, targetPath)
    if (process.platform !== 'win32') {
      fs.chmodSync(targetPath, 0o600)
    }
  } catch (err) {
    try {
      fs.rmSync(tempPath, { force: true })
    } catch {
      // Ignore temp cleanup failure when surfacing the primary write error.
    }
    throw err
  }

  return targetPath
}

export function readStoredCredentials(options: ConfigOptions = {}): StoredCredentials | null {
  const filePath = getCredentialsPath(options)
  if (!fs.existsSync(filePath)) {
    return null
  }
  assertSecureFilePermissions(filePath)
  const raw = fs.readFileSync(filePath, 'utf8')
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error(`Invalid JSON in credentials file: ${filePath}`)
  }
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    typeof (parsed as { token?: unknown }).token !== 'string' ||
    !(parsed as { token: string }).token.trim()
  ) {
    throw new Error(`Credentials file is missing a valid token: ${filePath}`)
  }
  const record = parsed as StoredCredentials
  return {
    ...record,
    token: record.token.trim(),
    serverUrl: normalizeServerUrl(record.serverUrl || DEFAULT_SERVER_URL)
  }
}

export function loadAuth(
  explicitServerUrl?: string,
  options: ConfigOptions = {}
): ResolvedAuth | null {
  const env = options.env ?? process.env
  const envToken = env.KNOTPORT_NETWORK_TOKEN?.trim()
  if (envToken) {
    return {
      token: envToken,
      serverUrl: resolveServerUrl(explicitServerUrl, null, options),
      source: 'env',
      tokenPrefix: envToken.slice(0, 12)
    }
  }

  const stored = readStoredCredentials(options)
  if (!stored) {
    return null
  }

  return {
    token: stored.token,
    serverUrl: resolveServerUrl(explicitServerUrl, stored, options),
    source: 'file',
    tokenId: stored.tokenId,
    tokenPrefix: stored.tokenPrefix ?? stored.token.slice(0, 12),
    accountId: stored.accountId,
    scopes: stored.scopes,
    expiresAt: stored.expiresAt
  }
}

export function clearCredentials(options: ConfigOptions = {}): boolean {
  const filePath = getCredentialsPath(options)
  if (!fs.existsSync(filePath)) {
    return false
  }
  fs.unlinkSync(filePath)
  return true
}
