import { join } from 'node:path'
import {
  loadWindowsSecurityAsync,
  type WindowsSecurityAddon
} from '../../shared/secure-storage/windows-security-addon'
import {
  decodeAntigravityWindowsToken,
  parseAntigravityWindowsSnapshot,
  projectAntigravityWindowsToken
} from './native-windows-token-decode'
import {
  createAntigravityFileCredentialBackend,
  forcesAntigravityFileStore
} from './native-file-credentials'
import type { AntigravityCredentialBackend } from './native-account-service'

const nativeTarget = 'gemini:antigravity'

export function getAntigravityWindowsHome(env: NodeJS.ProcessEnv): string {
  const home = Object.entries(env).find(([key]) => key.toUpperCase() === 'USERPROFILE')?.[1]
  if (!home) {
    throw new Error('Antigravity requires USERPROFILE to locate its Windows credentials.')
  }
  return home
}

async function security() {
  const loaded = await loadWindowsSecurityAsync()
  if ('error' in loaded) {
    throw new Error('The Antigravity Windows credential store is unavailable.')
  }
  return loaded.addon
}

class NativeCredentialReadFailure extends Error {
  constructor(readonly win32Code: number) {
    super('The Antigravity Windows credential store could not be read.')
  }
}

async function readNativeBytes(target: string): Promise<Uint8Array | null> {
  return readNativeBytesWith(await security(), target)
}

/** Whether Credential Manager holds agy's login; loads the addon without blocking, never prompts. */
export async function hasAntigravityWindowsCredential(target = nativeTarget): Promise<boolean> {
  return (await readNativeBytes(target)) !== null
}

function readNativeBytesWith(
  addon: Pick<WindowsSecurityAddon, 'readGenericCredential'>,
  target: string
): Uint8Array | null {
  let bytes: Uint8Array | null
  try {
    bytes = addon.readGenericCredential(target)
  } catch (error) {
    if (
      error instanceof Error &&
      'syscall' in error &&
      error.syscall === 'CredReadW' &&
      'win32Code' in error &&
      typeof error.win32Code === 'number' &&
      Number.isInteger(error.win32Code) &&
      error.win32Code > 0
    ) {
      if (error.win32Code === 1168) {
        return null
      }
      throw new NativeCredentialReadFailure(error.win32Code)
    }
    throw new Error('The Antigravity Windows credential store could not be read.')
  }
  if (bytes !== null && (!(bytes instanceof Uint8Array) || bytes.byteLength > 2560)) {
    throw new Error('The Antigravity Windows credential store could not be read.')
  }
  return bytes
}

export async function readAntigravityWindowsCredentialContents(
  target = nativeTarget
): Promise<string | null> {
  const bytes = await readNativeBytes(target)
  try {
    return bytes === null
      ? null
      : new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    throw new Error('The Antigravity Windows credential store could not be read.')
  }
}

export async function readAntigravityWindowsCredential(target = nativeTarget) {
  const bytes = await readNativeBytes(target)
  return bytes === null ? null : projectAntigravityWindowsToken(bytes)
}

export function isAntigravityWindowsFileHost(env: NodeJS.ProcessEnv): boolean {
  return forcesAntigravityFileStore(env, 'win32')
}

export function createAntigravityWindowsCredentialBackend(
  home: string,
  isFileHost = isAntigravityWindowsFileHost
): AntigravityCredentialBackend {
  const file = createAntigravityFileCredentialBackend(
    join(home, '.gemini', 'antigravity-cli', 'antigravity-oauth-token'),
    parseAntigravityWindowsSnapshot
  )
  function readNativeEffective(addon: Pick<WindowsSecurityAddon, 'readGenericCredential'>) {
    let nativeError: unknown
    try {
      const bytes = readNativeBytesWith(addon, nativeTarget)
      if (bytes !== null) {
        const decoded = decodeAntigravityWindowsToken(bytes)
        if (decoded) {
          return {
            ok: true as const,
            current: projectAntigravityWindowsToken(bytes, decoded),
            file: false as const
          }
        }
        nativeError = new Error('The Antigravity Windows credential store could not be decoded.')
      }
    } catch (error) {
      if (!(error instanceof NativeCredentialReadFailure)) {
        throw error
      }
      nativeError = error
    }
    return { ok: false as const, nativeError }
  }
  async function effectiveFileFallback(nativeError: unknown) {
    const current = await file.read()
    if (!current && nativeError) {
      throw nativeError
    }
    return { current, file: current !== null }
  }
  async function effectiveWith(
    addon?: Pick<WindowsSecurityAddon, 'readGenericCredential'>,
    fileHost = isFileHost(process.env)
  ) {
    if (fileHost) {
      return { current: await file.read(), file: true }
    }
    const native = readNativeEffective(addon ?? (await security()))
    return native.ok
      ? { current: native.current, file: false }
      : effectiveFileFallback(native.nativeError)
  }
  return {
    automaticSelection: () => Promise.resolve(false),
    parse: parseAntigravityWindowsSnapshot,
    async read() {
      return (await effectiveWith()).current
    },
    async write() {
      throw new Error('Overwriting Antigravity native credentials is disabled.')
    }
  }
}
