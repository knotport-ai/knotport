import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BotAvatarDraw } from '../../../shared/rpc-contract/bot-avatar-params'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import type { SpawnSourceControlAgent } from '../../text-generation/source-control-text-generation-types'
import { cancelAvatarRun, runAvatarStudio } from './avatar-studio-run'

const DRAWING = `<svg viewBox="0 0 120 120"><g data-anim="head"><circle cx="50" cy="70" r="40" fill="#EEEEEE"/><g data-anim="eyes"><rect x="30" y="60" width="6" height="18" fill="#222222"/><rect x="56" y="60" width="6" height="18" fill="#222222"/></g></g></svg>`
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])
const RUN = '11111111-2222-4333-8444-555555555555'
const OTHERS = '99999999-2222-4333-8444-555555555555'

let root = ''
/** A stand-in for an agent's CLI: writes down how it was started, then does what the test says. */
function agent(body: string): string {
  const script = join(root, 'agent.cjs')
  writeFileSync(
    script,
    `const fs = require('node:fs'), path = require('node:path')
if (process.argv.includes('--help')) { console.log('  --settings'); process.exit(0) }
if (process.argv.includes('mcp')) { console.log('[]'); process.exit(0) }
let input = ''
process.stdin.on('data', (chunk) => { input += chunk }).on('end', () => {
  fs.writeFileSync(${JSON.stringify(join(root, 'call.json'))}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), files: fs.readdirSync(process.cwd()), input }))
  const say = (event) => console.log(JSON.stringify(event))
  ${body}
})`
  )
  return `${quotePosixShell(process.execPath)} ${quotePosixShell(script)}`
}
const call = (): { args: string[]; cwd: string; files: string[]; input: string } =>
  JSON.parse(readFileSync(join(root, 'call.json'), 'utf8'))

const spawnAgent: SpawnSourceControlAgent = ({ binary, args, cwd, env }) =>
  Object.assign(spawn(binary, args, { cwd, env, stdio: 'pipe' }), {
    leaderExited: undefined,
    ready: undefined,
    outcomeLost: undefined
  })

const params = (over: object): ReturnType<typeof BotAvatarDraw.parse> =>
  BotAvatarDraw.parse({
    requestId: randomUUID(),
    agent: 'claude',
    kind: 'drawing',
    prompt: 'an owl with glasses',
    ...over
  })
const leftFolders = (): string[] =>
  readdirSync(join(root, 'tmp')).filter((name) => name.startsWith('knotport-avatar-'))

describe.skipIf(process.platform === 'win32')('drawing a bot’s picture', () => {
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'avatar-studio-test-'))
    mkdirSync(join(root, 'tmp'))
    vi.stubEnv('TMPDIR', join(root, 'tmp'))
    vi.stubEnv('HOME', root)
    vi.stubEnv('CODEX_HOME', join(root, 'codex'))
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    rmSync(root, { recursive: true, force: true })
  })
  const draw = (over: object, body: string, signal?: AbortSignal) =>
    runAvatarStudio(
      params(over),
      { resolvers: undefined, command: agent(body), spawnAgent },
      signal
    )

  it('asks Claude without a session or tools, in a folder that goes away', async () => {
    const result = await draw(
      {},
      `say({ type: 'result', result: 'Here it is:\\n' + ${JSON.stringify(DRAWING)} })`
    )
    expect(result).toMatchObject({ ok: true, kind: 'drawing' })
    const { args, cwd, input } = call()
    expect(args).toContain('--no-session-persistence')
    expect(args[args.indexOf('--tools') + 1]).toBe('')
    expect(cwd).toContain('knotport-avatar-')
    expect(existsSync(cwd)).toBe(false)
    expect(input).toContain('an owl with glasses')
    expect(leftFolders()).toEqual([])
  })

  it('answers only what the sanitizer lets through', async () => {
    const result = await draw(
      {},
      `say({ type: 'result', result: ${JSON.stringify(DRAWING.replace('</svg>', '<script>alert(1)</script></svg>'))} })`
    )
    expect(JSON.stringify(result)).not.toContain('script')
    await expect(
      draw({}, `say({ type: 'result', result: 'I would rather not.' })`)
    ).resolves.toEqual({ ok: false, reason: 'no-drawing' })
  })

  it('takes Codex’s own image and removes that run’s folder, no other', async () => {
    const images = join(root, 'codex', 'generated_images')
    mkdirSync(join(images, OTHERS), { recursive: true })
    mkdirSync(join(images, RUN))
    writeFileSync(join(images, OTHERS, 'theirs.png'), PNG)
    writeFileSync(join(images, RUN, 'ours.png'), PNG)
    const result = await draw(
      { agent: 'codex', kind: 'picture' },
      `say({ type: 'thread.started', thread_id: '${RUN}' }); say({ item: { type: 'agent_message', text: 'done' } })`
    )
    expect(result).toEqual({
      ok: true,
      kind: 'picture',
      mediaType: 'image/png',
      image: PNG.toString('base64')
    })
    expect(call().args).toContain('--ephemeral')
    expect(readdirSync(images)).toEqual([OTHERS])
  })

  it('removes the Antigravity conversation it opened even when the run fails', async () => {
    const home = join(root, '.gemini', 'antigravity-cli')
    mkdirSync(join(home, 'conversations'), { recursive: true })
    for (const id of [RUN, OTHERS]) {
      writeFileSync(join(home, 'conversations', `${id}.db`), '')
    }
    const result = await draw(
      { agent: 'antigravity' },
      `say({ conversation_id: '${RUN}' }); process.exitCode = 1`
    )
    expect(result).toMatchObject({ ok: false, reason: 'failed' })
    expect(readdirSync(join(home, 'conversations'))).toEqual([`${OTHERS}.db`])
  })

  it('hands over a picture to restyle, and refuses what is not one', async () => {
    await draw(
      { agent: 'codex', prompt: '', reference: PNG.toString('base64') },
      `say({ item: { type: 'agent_message', text: ${JSON.stringify(DRAWING)} } })`
    )
    const { args, files } = call()
    expect(files).toEqual(['character.png'])
    expect(args[args.indexOf('--image') + 1]).toContain('character.png')
    await expect(
      draw({ reference: Buffer.from('<svg/>').toString('base64') }, '')
    ).resolves.toEqual({ ok: false, reason: 'bad-reference' })
    expect(leftFolders()).toEqual([])
  })

  it('stops when canceled, by its id or with its window', async () => {
    const requestId = randomUUID()
    const byId = draw({ requestId }, 'setInterval(() => {}, 1000)')
    await vi.waitFor(() => expect(existsSync(join(root, 'call.json'))).toBe(true), 10_000)
    await expect(draw({ requestId }, '')).resolves.toEqual({ ok: false, reason: 'busy' })
    expect(cancelAvatarRun(requestId)).toBe(true)
    await expect(byId).resolves.toEqual({ ok: false, reason: 'canceled' })
    expect(cancelAvatarRun(requestId)).toBe(false)
    const window = new AbortController()
    window.abort()
    await expect(draw({}, '', window.signal)).resolves.toEqual({ ok: false, reason: 'canceled' })
    expect(leftFolders()).toEqual([])
  })

  it('never asks Claude for a still picture', async () => {
    await expect(draw({ kind: 'picture' }, '')).resolves.toEqual({
      ok: false,
      reason: 'no-image-tool'
    })
    expect(existsSync(join(root, 'call.json'))).toBe(false)
  })
})

it('needs words or a picture to start from', () => {
  const ask = { requestId: randomUUID(), agent: 'claude', kind: 'drawing', prompt: '  ' }
  expect(BotAvatarDraw.safeParse(ask).success).toBe(false)
  expect(BotAvatarDraw.safeParse({ ...ask, reference: 'aGk=' }).success).toBe(true)
})
