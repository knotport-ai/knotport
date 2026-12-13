import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  readAntigravityMacOSCredentialRevision,
  type AntigravityKeychainRevision
} from './native-macos-credentials'
import { readAntigravityLinuxCredential } from './native-linux-credentials'
import type { AntigravityCredentialBackend } from './native-account-service'
import type { AntigravityNativeCredential } from './native-credential-codec'
import {
  createAntigravityWindowsCredentialBackend,
  getAntigravityWindowsHome
} from './native-windows-credentials'
import {
  createAntigravityFileCredentialBackend,
  isAntigravityContainerOrWslHost,
  isAntigravityFileStorageHost
} from './native-file-credentials'
export {
  createAntigravityFileCredentialBackend,
  isAntigravityFileStorageHost
} from './native-file-credentials'

const markerPresent = (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    () => false
  )

function hostKeyring(): {
  read: () => Promise<AntigravityNativeCredential | null>
  /** Only where reading the secret can raise a dialog: the Linux keyring refuses when locked. */
  revision?: () => Promise<AntigravityKeychainRevision | null>
} {
  if (process.platform === 'darwin') {
    return {
      // Do not extract agy's secret OAuth payload from macOS Keychain; use non-secret attributes only.
      read: async () => null,
      revision: readAntigravityMacOSCredentialRevision
    }
  }
  if (process.platform === 'linux') {
    return {
      read: readAntigravityLinuxCredential
    }
  }
  throw new Error('Native Antigravity account switching is not supported on this host.')
}

/** agy writes this after a keyring timeout and may read its file store for a while after. */
export function antigravityKeyringFallbackMarker(home: string): string {
  return join(home, '.gemini', 'antigravity-cli', 'cache', 'antigravity-keyring-unavailable')
}

export function createAntigravityHostCredentialBackend(home: string): AntigravityCredentialBackend {
  if (process.platform === 'win32') {
    return createAntigravityWindowsCredentialBackend(getAntigravityWindowsHome(process.env))
  }
  const root = join(home, '.gemini', 'antigravity-cli')
  const file = createAntigravityFileCredentialBackend(join(root, 'antigravity-oauth-token'))
  if (
    isAntigravityFileStorageHost(process.env) ||
    (process.platform === 'linux' && isAntigravityContainerOrWslHost())
  ) {
    return file
  }
  const keyring = hostKeyring()
  const marker = antigravityKeyringFallbackMarker(home)
  async function refuseMarker() {
    if (await markerPresent(marker)) {
      throw new Error(
        'Antigravity has a keyring fallback marker; Knotport cannot verify which credential store agy will use.'
      )
    }
  }
  async function read() {
    await refuseMarker()
    return (await keyring.read()) ?? (await file.read())
  }
  const { revision } = keyring
  return {
    automaticSelection: async () => false,
    read,
    ...(revision
      ? {
          async readWithoutPrompt() {
            await refuseMarker()
            const item = await revision()
            // With no keychain item agy uses its token file, which reads without a prompt.
            return item ?? { credential: await file.read() }
          }
        }
      : {}),
    async write() {
      throw new Error('Overwriting Antigravity native credentials is disabled.')
    }
  }
}
