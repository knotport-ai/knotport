import { EventEmitter } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'
import { handOffToDesktopApp } from './macos-desktop-handoff'

const spawnProcess = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({
  app: { getPath: () => '/Applications/Knotport.app/Contents/MacOS/x' }
}))
vi.mock('@knotport/process-host', () => ({ spawnProcess }))

const TOKEN = `p_${'Ab3_'.repeat(8)}`
const LINK = `https://knotport.com/invite/${TOKEN}`
afterEach(() => vi.restoreAllMocks())

function spawnError(code: unknown): Error {
  return Object.assign(new Error(`spawn /usr/bin/open ${LINK}`), {
    code,
    path: '/usr/bin/open',
    spawnargs: ['-n', '/Applications/Knotport.app', '--args', LINK]
  })
}

function handOff(): unknown[] {
  const said: unknown[] = []
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void said.push(...args))
  }
  handOffToDesktopApp([LINK], { platform: 'darwin', env: {}, reapplyActivationPolicy: () => {} })
  return said
}

it('names only the error code when the app cannot be started', () => {
  spawnProcess.mockImplementation(() => {
    throw spawnError('ENOENT')
  })
  expect(handOff()).toEqual(['[window] Failed to hand activation to the desktop app (ENOENT)'])
})

it.each([
  ['EACCES', 'EACCES'],
  [LINK, 'unknown'],
  [undefined, 'unknown']
])('says the same of a later error with the code %s', (code, shown) => {
  const child = Object.assign(new EventEmitter(), { unref: vi.fn() })
  spawnProcess.mockReturnValue(child)
  const said = handOff()
  expect(spawnProcess.mock.lastCall?.[0].args).toContain(LINK)
  child.emit('error', spawnError(code))
  expect(said).toEqual([`[window] Failed to hand activation to the desktop app (${shown})`])
})
