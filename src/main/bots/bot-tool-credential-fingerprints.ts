import { readFile } from 'node:fs/promises'
import { parseStoredFile, type Stored } from './bot-tool-credential-envelope'
export async function readBotToolCredentialFingerprints(
  folder: string,
  path: string,
  ids: ReadonlySet<string>
) {
  if (ids.size === 0) {
    return () => new Map<string, unknown>()
  }
  const text = await readFile(path, 'utf8').catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return null
    }
    throw error
  })
  return fingerprintReader(parseStoredFile(folder, text).stored, ids)
}

export function fingerprintReader(sealed: Stored | undefined, ids: ReadonlySet<string>) {
  // Release the sealed entries after the first comparison.
  let fingerprints: Map<string, unknown> | undefined
  return () => {
    if (!fingerprints) {
      const store = sealed!
      fingerprints = new Map(
        [...ids].sort().map((id) => {
          const slot = store[id]
          const entry = slot?.entry
          return [
            id,
            entry?.kind === 'oauth'
              ? [entry.kind, entry.url, entry.grant]
              : (slot?.envelope ?? null)
          ]
        })
      )
      sealed = undefined
    }
    return fingerprints
  }
}
