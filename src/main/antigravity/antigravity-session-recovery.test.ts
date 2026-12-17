import { existsSync, writeFileSync } from 'node:fs'
import * as fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  antigravitySessionSlot,
  recoverAntigravitySessionStores,
  stripSlotLogin
} from './antigravity-session-store'
import { hasConversation, stageConversation } from './antigravity-session-migration'
import { ANTIGRAVITY_LAUNCH_SPEC as spec } from './antigravity-acp-launch-spec'
import { findAntigravityTranscriptSource } from './antigravity-transcript-source-discovery'
import {
  setupAntigravityReconcileHarness,
  cleanupAntigravityReconcileHarnesses,
  TEST_PROVIDER_SESSION_ID
} from './antigravity-transcript-reconcile.test-fixture'

vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof fs>()
  return { ...real, unlink: vi.fn(real.unlink) }
})

let root: string
let source: string
let target: string
const db = (dir: string) => join(dir, 'conversations', 'example.db')
beforeEach(async () => {
  root = await fs.mkdtemp(join(tmpdir(), 'agy-recovery-'))
  source = join(root, '.gemini', 'antigravity-cli')
  target = antigravitySessionSlot(root, 'session').store
  await fs.mkdir(join(source, 'conversations'), { recursive: true })
  await fs.mkdir(target, { recursive: true })
  await fs.writeFile(db(source), 'snapshot')
  await fs.writeFile(`${db(source)}-wal`, 'wal')
  await fs.mkdir(join(source, 'brain', 'example'), { recursive: true })
  await fs.writeFile(join(source, 'brain', 'example', 'log'), 'history')
})
afterEach(async () => {
  vi.restoreAllMocks()
  await cleanupAntigravityReconcileHarnesses()
  await fs.rm(root, { recursive: true, force: true })
})

function prepareResume() {
  return spec.prepareSessionStore({
    sessionId: 'session',
    resumeNativeId: 'example',
    args: ['acp'],
    prefixArgs: [],
    dataDirectory: root,
    env: { HOME: root, USERPROFILE: root },
    assertCurrent: () => {}
  })
}

async function retryResume() {
  const retry = await prepareResume()
  try {
    await retry.commitMigration()
    expect(await hasConversation(target, 'example')).toBe(true)
    expect(await fs.readFile(db(target), 'utf8')).toBe('snapshot')
  } finally {
    await retry.release()
  }
}

it('retries after explicit discard of a private database with new SQLite sidecars', async () => {
  await fs.unlink(`${db(source)}-wal`)
  const first = await prepareResume()
  const unrelated = join(target, 'conversations', 'another.db-shm')
  await fs.writeFile(unrelated, 'unrelated')
  for (const suffix of ['-shm', '-wal', '-journal']) {
    await fs.writeFile(db(target) + suffix, 'child', { flag: 'wx' })
  }
  await first.discardMigration()
  await first.release()
  expect(await fs.readdir(join(target, 'conversations'))).toEqual(['another.db-shm'])
  await retryResume()
  expect(await fs.readFile(unrelated, 'utf8')).toBe('unrelated')
})

it('recovers an interrupted private migration with a child-created SHM file and commits the retry', async () => {
  await stageConversation(source, target, 'example', () => {})
  const slot = antigravitySessionSlot(root, 'session')
  await fs.writeFile(slot.owner, JSON.stringify({ host: 2147483647, child: 2147483647 }))
  await fs.writeFile(`${db(target)}-shm`, 'child')
  expect(await fs.stat(`${db(target)}.migrating`)).toBeDefined()
  await retryResume()
  expect(await fs.readFile(`${db(target)}-wal`, 'utf8')).toBe('wal')
  await expect(fs.stat(`${db(target)}-shm`)).rejects.toMatchObject({ code: 'ENOENT' })
})

it('keeps an unstaged CLI sidecar in place and refuses to export over it', async () => {
  const cli = join(root, 'cli')
  await fs.mkdir(cli)
  const copy = await stageConversation(source, cli, 'example', () => {}, false)
  const sidecar = `${db(cli)}-shm`
  await fs.writeFile(sidecar, 'external')
  await copy!.discard()
  await expect(stageConversation(source, cli, 'example', () => {}, false)).rejects.toThrow(
    'sidecar already exists'
  )
  expect(await fs.readFile(sidecar, 'utf8')).toBe('external')
})

it('survives an exclusive publication collision without removing competing files', async () => {
  const main = db(target)
  const competing = join(target, 'brain', 'example', 'other')
  const check = () => {
    if (existsSync(`${main}-wal`) && !existsSync(main)) {
      writeFileSync(main, 'another writer', { flag: 'wx' })
      writeFileSync(`${main}-shm`, 'unrelated index', { flag: 'wx' })
      writeFileSync(competing, 'other log', { flag: 'wx' })
    }
  }
  await expect(stageConversation(source, target, 'example', check)).rejects.toMatchObject({
    code: 'EEXIST'
  })
  expect(await fs.readFile(main, 'utf8')).toBe('another writer')
  expect(await fs.readFile(competing, 'utf8')).toBe('other log')
  expect(await fs.readFile(`${main}-shm`, 'utf8')).toBe('unrelated index')
  expect((await fs.readdir(join(target, 'conversations'))).sort()).toEqual([
    'example.db',
    'example.db-shm'
  ])
})

it('rolls back after marker removal fails and preserves a replaced sidecar', async () => {
  const active = await prepareResume()
  const wal = `${db(target)}-wal`
  await fs.unlink(wal)
  await fs.writeFile(wal, 'competing sidecar')
  vi.mocked(fs.unlink).mockRejectedValueOnce(new Error('marker removal failed'))
  await expect(active.commitMigration()).rejects.toThrow('marker removal failed')
  expect(await hasConversation(target, 'example')).toBe(false)
  await active.release()
  const quarantine = (await fs.readdir(target)).find((name) => name.startsWith('.agy-sidecars-'))
  expect(await fs.readFile(join(target, quarantine!, 'example.db-wal'), 'utf8')).toBe(
    'competing sidecar'
  )
  await retryResume()
  expect(await fs.readFile(wal, 'utf8')).toBe('wal')
  expect(await fs.readFile(db(source), 'utf8')).toBe('snapshot')
})

it('carries sibling transcripts identified only in the Swarm roster', async () => {
  const swarm = join(source, 'brain', 'example', '.system_generated', 'swarm')
  await fs.mkdir(swarm, { recursive: true })
  await fs.writeFile(
    join(swarm, 'members.json'),
    JSON.stringify({ members: { worker: { conversation_id: 'worker-id', role: 'worker' } } })
  )
  await fs.mkdir(join(source, 'brain', 'worker-id'))
  await fs.writeFile(join(source, 'brain', 'worker-id', 'log'), 'worker history')
  const migration = await stageConversation(source, target, 'example', () => {})
  await migration!.commit()
  expect(await fs.readFile(join(target, 'brain', 'worker-id', 'log'), 'utf8')).toBe(
    'worker history'
  )
})

it('selects only committed slot transcripts and falls back when ownership changes', async () => {
  const rig = await setupAntigravityReconcileHarness('session')
  const id = TEST_PROVIDER_SESSION_ID
  const store = antigravitySessionSlot(rig.journalDatabase.stateDirectory, 'session').store
  const logs = join(store, 'brain', id, '.system_generated', 'logs')
  await fs.mkdir(logs, { recursive: true })
  await fs.mkdir(join(store, 'conversations'))
  const main = join(store, 'conversations', `${id}.db`)
  const marker = `${main}.migrating`
  await fs.writeFile(main, 'db')
  await fs.writeFile(marker, 'pending')
  await rig.writeTranscript(['original'])
  const current = join(logs, 'transcript_full.jsonl')
  await fs.writeFile(current, 'provisional')
  const find = () =>
    findAntigravityTranscriptSource(
      rig.view,
      id,
      new AbortController().signal,
      rig.journalDatabase.stateDirectory
    )
  await expect(find()).resolves.toMatchObject({ source: { files: [rig.transcriptPath] } })
  await fs.unlink(marker)
  await expect(find()).resolves.toMatchObject({ source: { files: [current] } })
  await fs.unlink(main)
  await expect(find()).resolves.toMatchObject({ source: { files: [rig.transcriptPath] } })
})

it('tries every secret even when the first removal fails', async () => {
  const slot = antigravitySessionSlot(root, 'session')
  await fs.mkdir(join(slot.store, 'antigravity-oauth-token'))
  await fs.mkdir(join(slot.store, 'cache'))
  await fs.mkdir(join(slot.gemini, 'config'))
  const secrets = [
    join(slot.store, 'settings.json'),
    join(slot.store, 'mcp_oauth_tokens.json'),
    join(slot.store, 'cache', 'acp-auth-state.json'),
    join(slot.gemini, 'config', 'config.json')
  ]
  for (const file of secrets) {
    await fs.writeFile(file, 'fixture')
  }
  await expect(stripSlotLogin(slot)).rejects.toThrow(AggregateError)
  for (const file of secrets) {
    await expect(fs.stat(file)).rejects.toMatchObject({ code: 'ENOENT' })
  }
})

it('recovers dead scratch owners and strips abandoned secrets while preserving live slots and history', async () => {
  const live = antigravitySessionSlot(root, 'live', true)
  const scratch = antigravitySessionSlot(root, 'abandoned', true)
  const saved = antigravitySessionSlot(root, 'session')
  for (const slot of [live, scratch, saved]) {
    await fs.mkdir(join(slot.store, 'conversations'), { recursive: true })
    await fs.writeFile(db(slot.store), 'history')
    await fs.writeFile(join(slot.store, 'antigravity-oauth-token'), 'fixture')
    await fs.writeFile(
      slot.owner,
      JSON.stringify({ host: 2147483647, child: slot === live ? process.pid : 2147483647 })
    )
  }
  await recoverAntigravitySessionStores(root)
  await expect(fs.stat(scratch.gemini)).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await fs.readFile(db(saved.store), 'utf8')).toBe('history')
  await expect(fs.stat(join(saved.store, 'antigravity-oauth-token'))).rejects.toMatchObject({
    code: 'ENOENT'
  })
  expect(await fs.readFile(join(live.store, 'antigravity-oauth-token'), 'utf8')).toBe('fixture')
})
