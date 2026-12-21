import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { isRecord } from '../../../shared/agent-status/child-work/agent-status-child-work-value-guards'
import { isValidGatewayOperatorKey } from '../../../shared/gateway/gateway-service-address'
import { getSecretStore } from '../../../shared/secure-storage/secret-store'
import { writeSecureJsonFile } from '../../../shared/secure-storage/secure-file'
import {
  allowsPlaintextKnotportCloudSession,
  isPackagedKnotportBuild
} from '../../knotport-profiles/cloud-auth/profile-cloud-auth-config'

const GATEWAY_SERVICE_KEY_FILENAME = 'gateway-service-key.json.enc'

type PersistedGatewayServiceKey =
  | { version: 1; format: 'encrypted-v1'; savedAt: number; ciphertext: string }
  | { version: 1; format: 'dev-plaintext-v1'; savedAt: number; key: string }

const memoryGatewayKeys = new Map<string, string>()
const changeListeners = new Set<() => void>()

function keyFilePath(userDataPath: string): string {
  return join(userDataPath, GATEWAY_SERVICE_KEY_FILENAME)
}

function notifyGatewayServiceKeyChanged(): void {
  for (const listener of changeListeners) {
    listener()
  }
}

export function onGatewayServiceKeyChanged(listener: () => void): () => void {
  changeListeners.add(listener)
  return () => {
    changeListeners.delete(listener)
  }
}

export function saveGatewayServiceKey(
  userDataPath: string,
  rawKey: string | null | undefined
): { saved: boolean; hasKey: boolean } {
  const path = keyFilePath(userDataPath)
  if (rawKey === null || rawKey === undefined || rawKey.trim() === '') {
    memoryGatewayKeys.delete(userDataPath)
    rmSync(path, { force: true })
    notifyGatewayServiceKeyChanged()
    return { saved: true, hasKey: false }
  }
  const key = rawKey.trim()
  if (!isValidGatewayOperatorKey(key)) {
    return { saved: false, hasKey: hasGatewayServiceKey(userDataPath) }
  }
  const secrets = getSecretStore()
  if (secrets.isEncryptionAvailable()) {
    const payload: PersistedGatewayServiceKey = {
      version: 1,
      format: 'encrypted-v1',
      savedAt: Date.now(),
      ciphertext: secrets.encryptString(key).toString('base64')
    }
    writeSecureJsonFile(path, payload)
    memoryGatewayKeys.set(userDataPath, key)
    notifyGatewayServiceKeyChanged()
    return { saved: true, hasKey: true }
  }
  if (allowsPlaintextKnotportCloudSession()) {
    const payload: PersistedGatewayServiceKey = {
      version: 1,
      format: 'dev-plaintext-v1',
      savedAt: Date.now(),
      key
    }
    writeSecureJsonFile(path, payload)
    memoryGatewayKeys.set(userDataPath, key)
    notifyGatewayServiceKeyChanged()
    return { saved: true, hasKey: true }
  }
  // Never spill an operator secret to unencrypted disk in production; keep it in memory until quit.
  memoryGatewayKeys.set(userDataPath, key)
  notifyGatewayServiceKeyChanged()
  return { saved: true, hasKey: true }
}

export function readGatewayServiceKey(
  userDataPath: string,
  env: NodeJS.ProcessEnv = process.env
): string | null {
  const cached = memoryGatewayKeys.get(userDataPath)
  if (cached && isValidGatewayOperatorKey(cached)) {
    return cached
  }
  const path = keyFilePath(userDataPath)
  if (existsSync(path)) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(path, 'utf-8'))
      if (
        isRecord(parsed) &&
        parsed.version === 1 &&
        parsed.format === 'encrypted-v1' &&
        typeof parsed.ciphertext === 'string'
      ) {
        const secrets = getSecretStore()
        if (secrets.isEncryptionAvailable()) {
          const decrypted = secrets.decryptString(Buffer.from(parsed.ciphertext, 'base64')).trim()
          if (isValidGatewayOperatorKey(decrypted)) {
            memoryGatewayKeys.set(userDataPath, decrypted)
            return decrypted
          }
        }
      } else if (
        isRecord(parsed) &&
        parsed.version === 1 &&
        parsed.format === 'dev-plaintext-v1' &&
        typeof parsed.key === 'string' &&
        allowsPlaintextKnotportCloudSession(env)
      ) {
        const key = parsed.key.trim()
        if (isValidGatewayOperatorKey(key)) {
          memoryGatewayKeys.set(userDataPath, key)
          return key
        }
      }
    } catch {
      // Corrupt or undecryptable file is treated as absent rather than crashing startup.
    }
  }
  if (!isPackagedKnotportBuild()) {
    const envKey = env.KNOTPORT_GATEWAY_KEY?.trim()
    if (isValidGatewayOperatorKey(envKey)) {
      return envKey
    }
  }
  return null
}

export function hasGatewayServiceKey(
  userDataPath: string,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  return readGatewayServiceKey(userDataPath, env) !== null
}
