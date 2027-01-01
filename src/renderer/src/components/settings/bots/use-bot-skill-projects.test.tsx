// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { BotSkillProjectView } from '../../../../../shared/bots/bot-skill-projects'
import {
  ownSkills,
  projectViews,
  useBotOwnSkills,
  useBotSkillProjects
} from './use-bot-skill-projects'

const scan = vi.hoisted(() => vi.fn())

vi.mock('@/lib/bot-hosts', () => ({ callBotRpc: scan }))

function project(repoId: string, name: string): BotSkillProjectView {
  return { repoId, name, status: 'local', skillsDir: `/home/fixture/${repoId}`, skills: [] }
}

function heldScan() {
  const held = Promise.withResolvers<{ projects: BotSkillProjectView[] }>()
  scan.mockReturnValueOnce(held.promise)
  return held
}

function openProjects(repoIds: string[]) {
  return renderHook((ids: string[]) => useBotSkillProjects({ hostId: 'local' }, 'linked', ids), {
    initialProps: repoIds
  })
}

beforeEach(() => {
  projectViews.entries.clear()
  ownSkills.entries.clear()
  scan.mockReset()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('keeps the newer scan when an older one of the same projects answers last', async () => {
  const older = heldScan()
  const { result, rerender } = openProjects(['a', 'b'])
  const newer = heldScan()
  rerender(['a', 'c'])
  await act(async () => newer.resolve({ projects: [project('a', 'new'), project('c', 'new')] }))
  await act(async () => older.resolve({ projects: [project('a', 'old'), project('b', 'old')] }))
  expect([...(result.current.views ?? [])].map(([id, view]) => [id, view.name])).toEqual([
    ['a', 'new'],
    ['c', 'new']
  ])
})

it('lets go of a project once it is off the list, and keeps the rest meanwhile', async () => {
  scan.mockResolvedValueOnce({ projects: [project('a', 'a'), project('b', 'b')] })
  const { result, rerender } = openProjects(['a', 'b'])
  await act(async () => {})
  const next = heldScan()
  rerender(['a'])
  expect([...(result.current.views?.keys() ?? [])]).toEqual(['a', 'b'])
  await act(async () => next.resolve({ projects: [project('a', 'a')] }))
  expect([...(result.current.views?.keys() ?? [])]).toEqual(['a'])
})

it('reports a failed read beside what it last read', async () => {
  scan.mockResolvedValueOnce({ projects: [project('a', 'a')] })
  const first = openProjects(['a'])
  await act(async () => {})
  first.unmount()
  scan.mockRejectedValueOnce(new Error('offline'))
  const { result } = openProjects(['a'])
  await act(async () => {})
  expect(result.current.failed).toBe(true)
  expect([...(result.current.views?.keys() ?? [])]).toEqual(['a'])
  scan.mockResolvedValueOnce({ projects: [project('a', 'a')] })
  await act(async () => result.current.retry())
  expect(result.current.failed).toBe(false)
})

it('tells unread own skills from a host that has none to send', async () => {
  const bot = { hostId: 'local', id: 'bot-1', agent: 'claude' } as const
  scan.mockRejectedValueOnce(new Error('offline'))
  const { result } = renderHook(() => useBotOwnSkills(bot))
  await act(async () => {})
  expect(result.current).toMatchObject({ own: undefined, failed: true })
  scan.mockResolvedValueOnce({ projects: [] })
  await act(async () => result.current.retry())
  expect(result.current).toMatchObject({ own: null, failed: false })
})

it('logs each failed read once as it ends, not again when a page opens over its failure', async () => {
  const bot = { hostId: 'local', id: 'bot-1', agent: 'claude' } as const
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  const projectsBusy = new Error('scan busy')
  const ownBusy = new Error('home folder locked')
  scan.mockImplementation((_host: unknown, _method: string, params: { botId?: string }) =>
    Promise.reject(params.botId ? ownBusy : projectsBusy)
  )
  const open = () =>
    renderHook(() => [
      useBotSkillProjects(bot, 'linked to bot-1', ['repo-1']),
      useBotOwnSkills(bot)
    ])
  const first = open()
  await act(async () => {})
  expect(logged.mock.calls).toEqual(
    expect.arrayContaining([
      ['[bots] skills of the projects (linked to bot-1) failed to load', projectsBusy],
      ['[bots] the bot’s own skills failed to load', ownBusy]
    ])
  )
  expect(logged).toHaveBeenCalledTimes(2)
  first.unmount()

  // Reopening reads both again; the failures shown meanwhile were logged already.
  const answers: (() => void)[] = []
  scan.mockImplementation(
    () => new Promise((resolve) => answers.push(() => resolve({ projects: [] })))
  )
  open()
  await act(async () => {})
  expect(logged).toHaveBeenCalledTimes(2)
  // Both reads end, so neither is left waiting after the test.
  expect(answers).toHaveLength(2)
  await act(async () => answers.forEach((answer) => answer()))
  expect(logged).toHaveBeenCalledTimes(2)
})
