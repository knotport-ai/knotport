import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { scopeMessageAttachmentsForSession } from '../../security/session-attachment-scope'
import { AgentSessionAttachmentStore } from './agent-session-attachment-store'
import { agentSessionAttachmentStoreRoot } from './agent-session-attachment-references'
import { copyLocalPathsIntoAttachmentStore } from './agent-session-attachment-path-copy'

const SESSION = '8070f15a-0000-4000-8000-000000000001'
let scratch = ''

afterEach(async () => {
  await rm(scratch, { recursive: true, force: true })
})

async function setUp() {
  scratch = await mkdtemp(join(tmpdir(), 'attachment-path-copy-'))
  const home = join(scratch, 'home')
  const stateDirectory = join(scratch, 'user-data')
  const root = agentSessionAttachmentStoreRoot(stateDirectory)
  await mkdir(root, { recursive: true })
  await mkdir(join(home, 'Downloads'), { recursive: true })
  return {
    home,
    stateDirectory,
    store: new AgentSessionAttachmentStore(root, { hasSession: () => true })
  }
}

it('copies a file from outside the store and the agent is sent the copy, never the original', async () => {
  const { home, stateDirectory, store } = await setUp()
  const original = join(home, 'Downloads', 'Screenshot 2026-12-10 at 16-32-20.png')
  await writeFile(original, 'png bytes')

  const first = await copyLocalPathsIntoAttachmentStore(store, [original], { home })
  const copy = first.attached[0]!.path
  expect(dirname(dirname(copy))).toBe(store.rootDir)
  expect(basename(copy)).toBe('Screenshot 2026-12-10 at 16-32-20.png')
  expect(await readFile(copy, 'utf8')).toBe('png bytes')

  // An edited or re-sent message names the copy, which is reused as it is.
  const again = await copyLocalPathsIntoAttachmentStore(store, [copy], { home })
  expect(again.attached).toEqual([{ sourcePath: copy, path: copy }])
  expect(await readdir(store.rootDir)).toHaveLength(1)

  const sent = scopeMessageAttachmentsForSession(
    SESSION,
    {
      kind: 'message',
      role: 'user',
      blocks: [
        { type: 'text', text: '[Image #1] checkthis' },
        { type: 'image-ref', path: copy }
      ]
    },
    stateDirectory
  )
  const imagePath = sent.blocks.flatMap((block) => (block.type === 'image-ref' ? [block.path] : []))
  expect(imagePath[0]).toContain(join('agent-session-attachments-scope', SESSION))
  expect(imagePath[0]).not.toBe(original)
  expect(await readFile(imagePath[0]!, 'utf8')).toBe('png bytes')
})

it('refuses a file in a folder the guard keeps secret, even reached through a link', async () => {
  const { home, store } = await setUp()
  await mkdir(join(home, '.ssh'), { recursive: true })
  await writeFile(join(home, '.ssh', 'id_ed25519'), 'secret')
  const disguised = join(home, 'Downloads', 'notes.txt')
  await symlink(join(home, '.ssh', 'id_ed25519'), disguised)

  const result = await copyLocalPathsIntoAttachmentStore(store, [disguised], { home })
  expect(result).toEqual({
    attached: [],
    skipped: [{ sourcePath: disguised, reason: 'permission-denied' }],
    failed: []
  })
  expect(await readdir(store.rootDir)).toEqual([])
})
