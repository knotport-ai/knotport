import { randomUUID } from 'node:crypto'
import { open, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const pending = new Set<() => Promise<void>>()

export function createTemporaryAudio(extension: string) {
  const path = join(tmpdir(), `knotport-voice-${randomUUID()}${extension}`)
  let created = false
  let writing: Promise<void> | undefined
  async function save(bytes: Uint8Array): Promise<void> {
    const file = await open(path, 'wx', 0o600)
    created = true
    try {
      await file.writeFile(bytes)
    } finally {
      await file.close()
    }
  }
  async function dispose(): Promise<void> {
    await writing?.catch(() => undefined)
    if (created) {
      await unlink(path).catch(() => undefined)
      created = false
    }
    pending.delete(dispose)
  }
  return {
    path,
    write(bytes: Uint8Array) {
      pending.add(dispose)
      writing = save(bytes)
      return writing
    },
    dispose
  }
}

export async function clearTemporaryAudio(): Promise<void> {
  await Promise.all(Array.from(pending, (dispose) => dispose()))
}
