import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import models from './models.json'
import type { ListeningProgress } from '../../../shared/speech/listening-protocol'

async function digest(path: string, signal: AbortSignal): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path, { signal })) {
    hash.update(chunk)
  }
  return hash.digest('hex')
}

export async function prepareListeningModels(
  dir: string,
  signal: AbortSignal,
  report: (progress: ListeningProgress) => void
): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const total = models.reduce((sum, model) => sum + model.size, 0)
  let complete = 0
  const missing: typeof models = []
  for (const model of models) {
    signal.throwIfAborted()
    report({ kind: 'progress', stage: 'checking', bytes: complete, total })
    if ((await digest(join(dir, model.file), signal).catch(() => null)) === model.sha) {
      complete += model.size
    } else {
      missing.push(model)
    }
  }
  for (const { file, size, sha, url } of missing) {
    const path = join(dir, file)
    signal.throwIfAborted()
    report({ kind: 'progress', stage: 'downloading', bytes: complete, total })
    let reported = performance.now()
    const temp = `${path}.${randomUUID()}.part`
    try {
      const response = await fetch(url, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(600000)]),
        credentials: 'omit'
      })
      if (!response.ok || !response.body) {
        throw new Error('Download failed')
      }
      const handle = await open(temp, 'wx', 0o600)
      let bytes = 0
      try {
        for await (const chunk of response.body) {
          bytes += chunk.byteLength
          if (bytes > size) {
            throw new Error('Invalid model size')
          }
          await handle.writeFile(chunk)
          const now = performance.now()
          if (now - reported >= 100) {
            report({ kind: 'progress', stage: 'downloading', bytes: complete + bytes, total })
            reported = now
          }
        }
      } finally {
        await handle.close()
      }
      if (bytes !== size || (await digest(temp, signal)) !== sha) {
        throw new Error('Invalid model digest')
      }
      signal.throwIfAborted()
      await rename(temp, path)
      complete += size
    } finally {
      await rm(temp, { force: true })
    }
  }
  signal.throwIfAborted()
  report({ kind: 'progress', stage: 'starting', bytes: total, total })
}
