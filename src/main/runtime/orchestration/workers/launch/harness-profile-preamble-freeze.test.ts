import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PreambleParams } from './worker-dispatch-preamble'

// Harness profiles are recorded and reported, but selecting one must not change a single byte of
// what workers and bots are told. These digests pin the rendered preambles for fixed inputs on
// each platform family; a change that alters them on purpose updates the digests with it.

const PLATFORMS = ['darwin', 'win32'] as const
const realPlatform = process.platform

const DISPATCH: PreambleParams = {
  taskId: 'task_preamble_freeze',
  dispatchId: 'ctx_preamble_freeze',
  taskSpec: 'Allow sub-dispatch.\nInspect the build and report.',
  coordinatorHandle: 'term_coordinator',
  workerHandle: 'term_worker',
  canDispatchSubWorkers: true,
  baseDrift: { base: 'origin/main', behind: 2, recentSubjects: ['Fix a', 'Fix b'] }
}

const DISPATCH_VARIANTS: Record<string, PreambleParams> = {
  terminal: DISPATCH,
  chat: {
    ...DISPATCH,
    workerHandle: 'knotport_session_id:11111111-2222-4333-8444-555555555555',
    coordinatorHandle: 'knotport_session_id:66666666-7777-4888-9999-000000000000',
    unreadMail: true
  },
  bareShellNoHelpers: { ...DISPATCH, workerKind: 'bare-shell', canDispatchSubWorkers: false }
}

const DISPATCH_DIGESTS = {
  'dispatch:bareShellNoHelpers': '9c486100372ff532a50bbfb72d3bcf2428727926c7a40d9546b4fbd8243c5262',
  'dispatch:chat': '52345b03e6c337262893c6afb35f08cd078725938e51fef25af26b5f3bcebbb8',
  'dispatch:terminal': '5d1569ffca1c279fc05fdcc8cd09ed0ed35ff252bc7980009f2181bc4477da9a'
}

const EXPECTED: Record<(typeof PLATFORMS)[number], Record<string, string>> = {
  darwin: {
    ...DISPATCH_DIGESTS,
    'bot:claude': 'c8a476127bf1c140d158fe3edec82554f0df392b576699a37ed081871a910102',
    'bot:codex': '31762f7ce821ab77ab598626faf95a9095ca5b0672c042a66ccf0800750f2803'
  },
  win32: {
    ...DISPATCH_DIGESTS,
    'bot:claude': '2506eb3f2d11c0eecd86d45356b2085b5e78224ca53e86c755773201e28eb457',
    'bot:codex': '9f6fb69534d18e1d2bdc0e89e4504682dbb191c98e59168fdd9e38e0d5332c64'
  }
}

function digest(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

async function render(platform: string): Promise<Record<string, string>> {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true })
  vi.resetModules()
  const { buildDispatchPreamble } = await import('./worker-dispatch-preamble')
  const { buildBotPreamble } = await import('../../../../bots/bot-preamble')
  const rendered: Record<string, string> = {}
  for (const [name, params] of Object.entries(DISPATCH_VARIANTS)) {
    rendered[`dispatch:${name}`] = buildDispatchPreamble(params)
  }
  for (const agent of ['claude', 'codex'] as const) {
    rendered[`bot:${agent}`] = buildBotPreamble({
      agent,
      name: 'Docs',
      soul: 'Keep the docs tidy.',
      memory: '- The owner prefers short answers.',
      heartbeat: null
    })
  }
  return rendered
}

afterEach(() => {
  Object.defineProperty(process, 'platform', { value: realPlatform, configurable: true })
  vi.resetModules()
})

describe('harness profile preamble freeze', () => {
  it.each(PLATFORMS)(
    'leaves rendered bot and dispatch preambles unchanged on %s',
    async (platform) => {
      const rendered = await render(platform)
      for (const text of Object.values(rendered)) {
        expect(text).not.toMatch(/harness|frontier-native/i)
      }
      expect(
        Object.fromEntries(Object.entries(rendered).map(([name, text]) => [name, digest(text)]))
      ).toEqual(EXPECTED[platform])
    }
  )
})
