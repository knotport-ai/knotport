import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { pathToFileURL } from 'node:url'
import {
  forgetSessionReadScopesForTests,
  recordLaunchReadScope
} from '../security/session-read-scope'
import type { SessionCapabilityTokenPayload } from '../security/session-capability-token'
import { agentCallerHostPathAccess } from '../runtime/rpc/methods/agent-caller-host-path-access'
import { AgentSessionAttachmentStore } from '../native-chat/agent-session-attachments/agent-session-attachment-store'
import { copyLocalAttachmentToStore } from './bot-attachment-images'

let scratch = ''
const SESSION = 'bot-tomorrow-chat'
const BOT: SessionCapabilityTokenPayload = {
  principalKind: 'bot',
  botId: 'tomorrow',
  sessionId: SESSION,
  actsFor: 'owner',
  tainted: false,
  issuedAt: 0,
  expiresAt: Number.MAX_SAFE_INTEGER,
  tokenId: 'token',
  gen: 1
}

afterEach(async () => {
  forgetSessionReadScopesForTests()
  await rm(scratch, { recursive: true, force: true })
})

async function botOnHost() {
  scratch = await mkdtemp(join(tmpdir(), 'bot-host-path-'))
  const home = join(scratch, 'home')
  const workspace = join(home, 'bots', 'tomorrow')
  const elsewhere = join(home, 'Documents')
  const root = join(scratch, 'user-data', 'agent-session-attachments')
  await Promise.all([
    mkdir(join(home, '.ssh'), { recursive: true }),
    mkdir(workspace, { recursive: true }),
    mkdir(elsewhere, { recursive: true }),
    mkdir(root, { recursive: true })
  ])
  await writeFile(join(home, '.ssh', 'id_ed25519'), 'secret key')
  await writeFile(join(home, '.netrc'), 'machine example.com password hunter2')
  await writeFile(join(elsewhere, 'tax-return.pdf'), 'private')
  // A workspace-yolo bot launched under the guard (minus the shared temp folders this test lives in),
  // then calling back with its session's capability.
  recordLaunchReadScope(
    { sessionId: SESSION, platform: 'linux', cwd: workspace },
    {
      sandboxed: true,
      profile: 'workspace-yolo',
      readableRoots: [],
      writableRoots: [workspace],
      deniedReadPaths: []
    }
  )
  const access = { home, ...agentCallerHostPathAccess(BOT) }
  return {
    home,
    workspace,
    elsewhere,
    access,
    store: new AgentSessionAttachmentStore(root, { hasSession: () => true })
  }
}

const refused = (failure: { code: string }) => new Error(failure.code)

it('copies a file the bot can read itself, and nothing its guard keeps from it, by any name', async () => {
  const { home, workspace, elsewhere, access, store } = await botOnHost()
  const chart = join(workspace, 'chart.png')
  await writeFile(chart, 'png bytes')

  const copy = await copyLocalAttachmentToStore(store, chart, refused, true, access)
  expect(dirname(dirname(copy))).toBe(store.rootDir)
  expect(basename(copy)).toBe('chart.png')
  expect(await readFile(copy, 'utf8')).toBe('png bytes')

  await symlink(join(home, '.ssh', 'id_ed25519'), join(workspace, 'notes.txt'))
  await symlink(join(elsewhere, 'tax-return.pdf'), join(workspace, 'report.pdf'))
  const kept = [
    join(home, '.ssh', 'id_ed25519'),
    join(home, '.netrc'),
    pathToFileURL(join(home, '.ssh', 'id_ed25519')).href,
    join(workspace, 'notes.txt'),
    join(elsewhere, 'tax-return.pdf'),
    join(workspace, 'report.pdf'),
    join(workspace, '..', '..', 'Documents', 'tax-return.pdf')
  ]
  for (const path of kept) {
    await expect(copyLocalAttachmentToStore(store, path, refused, true, access)).rejects.toThrow(
      'attachmentUnreadable'
    )
  }
  // A stored upload of another chat is no shortcut either.
  await expect(copyLocalAttachmentToStore(store, copy, refused, true, access)).rejects.toThrow(
    'attachmentUnreadable'
  )
  expect(await readdir(store.rootDir)).toHaveLength(1)
})

it('keeps guard secrets from the owner too, while copying the owner any other file', async () => {
  const { home, elsewhere, store } = await botOnHost()
  const owner = { home }
  const copy = await copyLocalAttachmentToStore(
    store,
    join(elsewhere, 'tax-return.pdf'),
    refused,
    true,
    owner
  )
  expect(await readFile(copy, 'utf8')).toBe('private')
  await symlink(join(home, '.ssh', 'id_ed25519'), join(elsewhere, 'key.txt'))
  for (const path of [
    join(home, '.ssh', 'id_ed25519'),
    join(home, '.netrc'),
    join(elsewhere, 'key.txt'),
    pathToFileURL(join(home, '.netrc')).href
  ]) {
    await expect(copyLocalAttachmentToStore(store, path, refused, true, owner)).rejects.toThrow(
      'attachmentUnreadable'
    )
  }
  expect(await readdir(store.rootDir)).toHaveLength(1)
})
