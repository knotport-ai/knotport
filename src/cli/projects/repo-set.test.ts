import { afterEach, expect, it, vi } from 'vitest'
import type { HandlerContext } from '../dispatch/dispatch'
import { REPO_COMMAND_SPECS } from '../specs/repo'
import { REPO_HANDLERS } from './repo'

afterEach(() => {
  vi.restoreAllMocks()
})

function cli(extra: Record<string, string | boolean>) {
  const call = vi.fn().mockResolvedValue({ result: { repo: { displayName: 'Studio One' } } })
  vi.spyOn(console, 'log').mockImplementation(() => {})
  const context: HandlerContext = {
    cwd: '.',
    client: { call } as unknown as HandlerContext['client'],
    json: true,
    flags: new Map(Object.entries({ repo: 'id:demo', ...extra }))
  }
  return { call, set: () => REPO_HANDLERS['repo set']!(context) }
}

it('advertises the flag and sends only the display name to the existing settings update', async () => {
  expect(REPO_COMMAND_SPECS.find((s) => s.path.join(' ') === 'repo set')?.allowedFlags).toContain(
    'display-name'
  )
  const { call, set } = cli({ 'display-name': '  Studio One  ' })
  await set()
  expect(call).toHaveBeenCalledExactlyOnceWith('repo.update', {
    repo: 'id:demo',
    updates: { displayName: 'Studio One' }
  })
})
it.each(['', '  ', true])(
  'rejects a missing or blank name (%s) before other settings change',
  async (value) => {
    const { call, set } = cli({ 'display-name': value, 'external-worktree-visibility': 'hide' })
    await expect(set()).rejects.toThrow(/display-name/)
    expect(call).not.toHaveBeenCalled()
  }
)
it('can rename and change overrides in one call', async () => {
  const { call, set } = cli({
    'display-name': 'Studio One',
    'browser-profile': 'inherit',
    'external-worktree-visibility': 'show'
  })
  await set()
  expect(call).toHaveBeenCalledExactlyOnceWith('repo.update', {
    repo: 'id:demo',
    updates: {
      displayName: 'Studio One',
      browserProfileId: null,
      externalWorktreeVisibility: 'show'
    }
  })
})
it('does not clear the display name when omitted', async () => {
  const { call, set } = cli({ 'external-worktree-visibility': 'inherit' })
  await set()
  expect(call).toHaveBeenCalledExactlyOnceWith('repo.update', {
    repo: 'id:demo',
    updates: { externalWorktreeVisibility: null }
  })
})
