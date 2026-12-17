import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import { join } from 'node:path'
import { errnoCodeOrUnknown } from '../../../shared/errors/errno-code'
import {
  speechSegmentKey,
  type ListeningUtterance
} from '../../../shared/speech/listening-protocol'
import { ensureOwnedPrivateDirAsync } from '../../daemon/endpoint/publication/daemon-socket-endpoint-path'
import { getKnotportProfileAuthStatusAsync } from '../../knotport-profiles/cloud-auth/profile-cloud-auth-status'
import {
  getKnotportProfileDirectory,
  getProfileUserDataPath
} from '../../knotport-profiles/profile-storage-paths'
import { listeningGeneration } from './account'

const pending = new Map<string, Promise<void>>()

// Only main resolves the profile, account and filename. No workspace or agent
// file API gets a path, and a renderer-supplied chat ID is never a path component.
async function location(id: string, generation: number, create: boolean): Promise<string> {
  const root = getProfileUserDataPath()
  const auth = await getKnotportProfileAuthStatusAsync(root)
  if (generation !== listeningGeneration() || (auth.cloud && auth.state !== 'connected')) {
    throw new Error('Listening account unavailable')
  }
  const key = createHash('sha256')
    .update(JSON.stringify([auth.cloud?.userId ?? null, id]))
    .digest('hex')
  const parent = join(getKnotportProfileDirectory(auth.activeProfileId, root), 'listening')
  const dir = join(parent, key)
  const uid = process.getuid?.()
  if (uid === undefined) {
    throw new Error('Private storage unavailable')
  }
  for (const path of [parent, dir]) {
    if (create) {
      await ensureOwnedPrivateDirAsync(path, uid)
    } else {
      const entry = await lstat(path)
      if (!entry.isDirectory() || entry.uid !== uid || (entry.mode & 0o077) !== 0) {
        throw new Error('Unsafe transcript directory')
      }
    }
  }
  return join(dir, 'listening-transcript.txt')
}

async function openPrivate(path: string, writing: boolean) {
  const flags = writing
    ? constants.O_CREAT | constants.O_WRONLY | constants.O_APPEND
    : constants.O_RDONLY
  const file = await open(path, flags | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600)
  try {
    const entry = await file.stat()
    if (
      !entry.isFile() ||
      entry.nlink !== 1 ||
      entry.uid !== process.getuid?.() ||
      (entry.mode & 0o077) !== 0
    ) {
      throw new Error('Unsafe transcript file')
    }
    return file
  } catch (error) {
    await file.close()
    throw error
  }
}

export async function readTranscript(id: string, mode: 'check' | 'read'): Promise<string | null> {
  const generation = listeningGeneration()
  try {
    const path = await location(id, generation, false)
    await pending.get(path)
    const file = await openPrivate(path, false)
    let text: string
    try {
      text = mode === 'read' ? await file.readFile('utf8') : ''
    } finally {
      await file.close()
    }
    return generation === listeningGeneration() ? text : null
  } catch (error) {
    if (errnoCodeOrUnknown(error) === 'ENOENT') {
      return null
    }
    throw new Error('Cannot read private transcript')
  }
}

const speakers = { remote: 'Remote', 'local-mic': 'Local microphone', unassigned: 'Unassigned' }

export async function startTranscript(id: string, generation: number) {
  const path = await location(id, generation, true)
  const file = await openPrivate(path, true)
  await file.close()
  const finalized = new Set<string>()
  let currentRun = ''
  return {
    append(run: string, speech: ListeningUtterance): Promise<void> | undefined {
      const text = speech.text.trim().replace(/\s+/g, ' ')
      if (!speech.final || !text || generation !== listeningGeneration()) {
        return
      }
      if (run !== currentRun) {
        currentRun = run
        finalized.clear()
      }
      if (finalized.has(speechSegmentKey(speech))) {
        return
      }
      finalized.add(speechSegmentKey(speech))
      const speaker = speech.roomMic ? 'Room microphone (unassigned)' : speakers[speech.speaker]
      const line = `[${new Date().toISOString()}] ${speaker}: ${text}\n`
      const write = (pending.get(path) ?? Promise.resolve()).then(async () => {
        const handle = await openPrivate(path, true)
        try {
          await handle.appendFile(line)
        } finally {
          await handle.close()
        }
      })
      const done = write
        .catch(() => {})
        .finally(() => {
          if (pending.get(path) === done) {
            pending.delete(path)
          }
        })
      pending.set(path, done)
      return write
    },
    drain: () => pending.get(path)
  }
}
