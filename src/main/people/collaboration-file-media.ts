// Media type, size cap and digest for files a shared space receives from this computer.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'

export const MAX_COLLABORATION_REVISION_BYTES = 25 * 1024 * 1024

type MimeLookup = (name: string) => string | false
let mimeLookupLoader: Promise<MimeLookup> | null = null

function loadMimeLookup(): Promise<MimeLookup> {
  mimeLookupLoader ??= import('mime-types')
    .then((mod) => mod.lookup)
    .catch((error: unknown) => {
      mimeLookupLoader = null
      throw error
    })
  return mimeLookupLoader
}

export async function collaborationMediaType(name: string): Promise<string> {
  try {
    const found = (await loadMimeLookup())(name)
    return found && found.length <= 128 ? found : 'application/octet-stream'
  } catch {
    return 'application/octet-stream'
  }
}

export function sha256OfFile(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    createReadStream(filePath)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')))
  })
}
