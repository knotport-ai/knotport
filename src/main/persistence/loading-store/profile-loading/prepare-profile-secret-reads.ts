import { getSecretStore, hasSecretStore } from '../../../../shared/secure-storage/secret-store'
import type { ProtectedSecretDecryption } from '../../../credentials/protected-secret-persistence'
import { isKnotportdSealedSecret } from '../../../knotportd/credentials/knotportd-secret-sealing'
import { isRecord } from '../../profile-state/documents/profile-state-document-validation'

export async function prepareProfileSecretReads(
  state: Record<string, unknown> | undefined
): Promise<ReadonlyMap<string, ProtectedSecretDecryption> | undefined> {
  if (!state || !hasSecretStore()) {
    return undefined
  }
  const secrets = getSecretStore()
  const decrypt = secrets.decryptElectronStringAsync?.bind(secrets)
  if (!decrypt) {
    return undefined
  }
  const settings = isRecord(state.settings) ? state.settings : undefined
  const ui = isRecord(state.ui) ? state.ui : undefined
  const recoveries: unknown[] = Array.isArray(state.sshPtyConsumerRecoveries)
    ? state.sshPtyConsumerRecoveries
    : []
  const values = new Set(
    [
      settings?.opencodeSessionCookie,
      settings?.httpProxyUrl,
      ui?.browserKagiSessionLink,
      ...recoveries.map((record) => (isRecord(record) ? record.ownerLease : null))
    ].filter((value): value is string => typeof value === 'string' && value.length > 0)
  )
  const outcomes = new Map<string, ProtectedSecretDecryption>()
  await Promise.all(
    [...values].map(async (value) => {
      const bytes = Buffer.from(value, 'base64')
      if (!/^v1[01]$/.test(bytes.toString('ascii', 0, 3)) && !isKnotportdSealedSecret(bytes)) {
        outcomes.set(value, { plaintext: '', status: 'failed' })
        return
      }
      try {
        outcomes.set(value, { plaintext: await decrypt(bytes), status: 'decrypted' })
      } catch {
        outcomes.set(value, { plaintext: '', status: 'unavailable' })
      }
    })
  )
  return outcomes
}
