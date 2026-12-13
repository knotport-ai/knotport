// Always report available to prevent plaintext fallback; throw on seal/unseal when the key is unavailable.
import type { SecretStore } from '../../../shared/secure-storage/secret-store'
import { sweepStaleRecordStaging } from './knotportd-secret-key-record'
import {
  knotportdSecretStatePath,
  resolveState,
  type KnotportdSecretStorePrepareOptions,
  type StoreState
} from './knotportd-secret-key-resolution'
import { openKnotportdSecret, sealKnotportdSecret } from './knotportd-secret-sealing'
import { describeKnotportdHostKeyGap } from './knotportd-secret-protection-gap'

export type KnotportdSecretStore = SecretStore & {
  prepare(options: KnotportdSecretStorePrepareOptions): Promise<boolean>
}

export function createKnotportdSecretStore(
  log: (message: string) => void = (message) => console.warn(message)
): KnotportdSecretStore {
  let state: StoreState = { kind: 'pending' }
  const readyKey = (): Buffer => {
    if (state.kind === 'ready') {
      return state.key
    }
    throw new Error(
      state.kind === 'unavailable'
        ? state.message
        : 'knotportd_secret_store_not_prepared — the headless secret store has not loaded its key yet'
    )
  }
  return {
    isEncryptionAvailable: () => state.kind !== 'plaintext',
    encryptString: (plainText) => sealKnotportdSecret(readyKey(), plainText),
    decryptString: (cipher) => openKnotportdSecret(readyKey(), cipher),
    describeProtectionGap: () => {
      switch (state.kind) {
        case 'ready':
          return state.gap
        case 'unavailable':
          return state.message
        case 'plaintext':
          return state.reason
        case 'pending':
          return "Knotport's headless server has not loaded its credential key yet."
      }
    },
    describeSealing: () => {
      switch (state.kind) {
        case 'ready':
          return { kind: 'host-key', warning: state.gap ?? describeKnotportdHostKeyGap(false) }
        case 'unavailable':
          return { kind: 'none', reason: state.message }
        case 'plaintext':
          return { kind: 'none', reason: state.reason }
        case 'pending':
          return {
            kind: 'none',
            reason: "Knotport's headless server has not loaded its credential key yet."
          }
      }
    },
    async prepare(next) {
      sweepStaleRecordStaging(knotportdSecretStatePath(next))
      state = await resolveState(next, log)
      return state.kind === 'ready'
    }
  }
}
