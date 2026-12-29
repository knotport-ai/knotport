// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeTestBot } from '../../../../../shared/bots/bot.test-fixture'
import type { BotSkillProjectView } from '../../../../../shared/bots/bot-skill-projects'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { LinkProjectRow } from './BotSkillProjectPicker'
import { projectViews } from './use-bot-skill-projects'

const scan = vi.hoisted(() => vi.fn())

vi.mock('@/lib/bot-hosts', () => ({ callBotRpc: scan }))

const repos: Repo[] = [
  { id: 'repo-a', path: '/home/fixture/alpha', displayName: 'alpha', badgeColor: '', addedAt: 1 },
  { id: 'repo-b', path: '/home/fixture/beta', displayName: 'beta', badgeColor: '', addedAt: 2 }
]

function view(repoId: string): BotSkillProjectView {
  return { repoId, name: repoId, status: 'local', skillsDir: `/home/fixture/${repoId}`, skills: [] }
}

function heldScan() {
  const held = Promise.withResolvers<{ projects: BotSkillProjectView[] }>()
  scan.mockReturnValueOnce(held.promise)
  return held
}

function openPicker(linked: string[] = []) {
  const onChange = vi.fn()
  const bot = makeTestBot({ id: 'bot_research', name: 'Research desk', agent: 'claude' })
  const rendered = render(
    <LinkProjectRow bot={bot} repos={repos} linked={linked} onChange={onChange} />
  )
  fireEvent.click(screen.getByRole('button', { name: 'Link a project' }))
  return { ...rendered, onChange }
}

function projectOption(name: string): HTMLElement {
  return screen.getByRole('option', { name: new RegExp(name) })
}

beforeEach(() => {
  projectViews.entries.clear()
  scan.mockReset()
})

afterEach(cleanup)

it('offers no project as linkable until the scan answers', async () => {
  const held = heldScan()
  openPicker(['repo-b'])

  expect(projectOption('alpha').getAttribute('aria-disabled')).toBe('true')
  // A linked project can always be unlinked.
  expect(projectOption('beta').getAttribute('aria-disabled')).toBe('false')

  await act(async () => held.resolve({ projects: [view('repo-a'), view('repo-b')] }))
  expect(projectOption('alpha').getAttribute('aria-disabled')).toBe('false')
})

it('shows one failed line with one Try again when the first scan fails', async () => {
  const held = heldScan()
  openPicker()
  await act(async () => held.reject(new Error('host unreachable')))

  expect(screen.getByText('Couldn’t load skills')).toBeTruthy()
  expect(screen.queryByRole('option')).toBeNull()
  expect(screen.queryByText('No projects yet')).toBeNull()
  expect(screen.queryByText(/host unreachable/)).toBeNull()
  expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1)

  const again = heldScan()
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await act(async () => again.resolve({ projects: [view('repo-a'), view('repo-b')] }))
  expect(screen.queryByText('Couldn’t load skills')).toBeNull()
  expect(projectOption('alpha').getAttribute('aria-disabled')).toBe('false')
})

it('keeps the projects it knows beside a short notice when a later scan fails', async () => {
  const first = heldScan()
  const { unmount } = openPicker()
  await act(async () => first.resolve({ projects: [view('repo-a'), view('repo-b')] }))
  unmount()

  const second = heldScan()
  openPicker()
  await act(async () => second.reject(new Error('host unreachable')))

  expect(screen.getByText('Couldn’t load skills')).toBeTruthy()
  expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1)
  expect(projectOption('alpha').getAttribute('aria-disabled')).toBe('false')
  expect(projectOption('beta').getAttribute('aria-disabled')).toBe('false')
})

it('never offers a project its host no longer has, and still lets a linked one go', async () => {
  const held = heldScan()
  openPicker(['repo-b'])
  await act(async () =>
    held.resolve({
      projects: [
        { ...view('repo-a'), status: 'missing' },
        { ...view('repo-b'), status: 'missing' }
      ]
    })
  )
  expect(projectOption('alpha').getAttribute('aria-disabled')).toBe('true')
  expect(projectOption('beta').getAttribute('aria-disabled')).toBe('false')
  expect(screen.queryByText('No skills')).toBeNull()
})

it('lets a failure stand alone when the projects read before offer no choice', async () => {
  const first = heldScan()
  const { unmount } = openPicker()
  const remote = (repoId: string): BotSkillProjectView => ({ ...view(repoId), status: 'remote' })
  await act(async () => first.resolve({ projects: [remote('repo-a'), remote('repo-b')] }))
  unmount()

  const second = heldScan()
  openPicker()
  await act(async () => second.reject(new Error('host unreachable')))
  expect(screen.getByText('Couldn’t load skills')).toBeTruthy()
  expect(screen.queryByRole('option')).toBeNull()
  // What the list held stays only as its unseen place.
  for (const held of screen.getAllByText('Not available yet')) {
    expect(held.closest('[aria-hidden="true"]')).not.toBeNull()
  }
  expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1)
})

it('logs a refused scan once as it ends, not again when the picker opens over it', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  const reason = new Error('host unreachable')
  const first = heldScan()
  const { unmount } = openPicker()
  await act(async () => first.reject(reason))
  expect(logged.mock.calls).toEqual([
    ['[bots] skills of the projects (every project) failed to load', reason]
  ])
  unmount()

  const second = heldScan()
  openPicker()
  await act(async () => {})
  expect(logged).toHaveBeenCalledTimes(1)
  await act(async () => second.reject(reason))
  expect(logged).toHaveBeenCalledTimes(2)
  logged.mockRestore()
})

// Enter and Space press Try again, as on any button; the menu around it never takes them as choosing.
for (const [name, key] of [
  ['Enter', '{Enter}'],
  ['Space', ' ']
] as const) {
  it(`reads the scan again on ${name} at Try again beside the projects, choosing none`, async () => {
    const user = userEvent.setup()
    const first = heldScan()
    const { unmount } = openPicker(['repo-a'])
    await act(async () => first.resolve({ projects: [view('repo-a'), view('repo-b')] }))
    unmount()

    const second = heldScan()
    const { onChange } = openPicker(['repo-a'])
    await act(async () => second.reject(new Error('host unreachable')))
    // A search leaves one project highlighted, which Enter in the menu would choose.
    await user.type(screen.getByRole('combobox'), 'beta')
    heldScan()
    screen.getByRole('button', { name: 'Try again' }).focus()
    await user.keyboard(key)
    expect(onChange).not.toHaveBeenCalled()
    expect(scan).toHaveBeenCalledTimes(3)
  })

  it(`reads the scan again on ${name} at Try again standing alone`, async () => {
    const user = userEvent.setup()
    const first = heldScan()
    const { onChange } = openPicker(['repo-a'])
    await act(async () => first.reject(new Error('host unreachable')))
    heldScan()
    screen.getByRole('button', { name: 'Try again' }).focus()
    await user.keyboard(key)
    expect(onChange).not.toHaveBeenCalled()
    expect(scan).toHaveBeenCalledTimes(2)
  })
}
