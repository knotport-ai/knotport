import { join } from 'node:path'
import { prepareKnotportdSecretStore } from '../host-runtime/knotportd-host-adapters'

export async function prepareKnotportdSecretStoreAndMigrate(userDataPath: string): Promise<void> {
  const { getSecretStore } = await import('../../../shared/secure-storage/secret-store')
  const { reportSecretProtectionGap } = await import('../../host/secret-protection-report')
  const { migratePlaintextCredentials, knotportdCredentialRoot } =
    await import('./knotportd-plaintext-credential-migration')
  // Keep sealing keys outside disposable KNOTPORT_USER_DATA roots.
  if (await prepareKnotportdSecretStore(knotportdCredentialRoot(), userDataPath)) {
    await migratePlaintextCredentials(getSecretStore())
  }
  await reportSecretProtectionGap({ dataFile: join(userDataPath, 'knotport-data.json') })
}
