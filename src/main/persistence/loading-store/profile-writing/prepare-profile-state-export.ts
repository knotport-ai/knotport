import type { ProtectedSecretPersistence } from '../../../credentials/protected-secret-persistence'
import type { StateSerializationSecretHandlingOperations } from './state-serialization-secret-handling'

export type PreparedProfileStateExport = {
  readonly json: string
  commit(): void
}

/** Accept secret retention only after the export commits. */
export function prepareProfileStateExport(
  serialization: StateSerializationSecretHandlingOperations,
  secrets: ProtectedSecretPersistence
): PreparedProfileStateExport {
  const built = serialization.buildStateToSave()
  let committed = false
  return {
    json: built.payload.toString('utf8'),
    commit: () => {
      if (!committed) {
        secrets.commitRetentionUpdates(built.protectedSecretUpdates)
        committed = true
      }
    }
  }
}
