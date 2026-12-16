import { afterEach, expect, it, vi } from 'vitest'
import { suggestWorktreeName } from '../../../../../../shared/worktree/naming/worktree-name-suggestion'
import { getSuggestedWorktreeName } from './worktree-name-suggestions'

afterEach(() => vi.useRealTimers())

it('agrees with mobile when the desktop sidebar groups live rows by repo', () => {
  vi.setSystemTime(new Date(2026, 0, 5))
  const first = { path: '/project/0105-01', branch: 'refs/heads/feature/0105-03' }
  const second = { path: '/other/old-folder', displayName: '0105-02' }
  const retired = ['0105-04']
  const desktop = getSuggestedWorktreeName({ project: [first], other: [second] }, retired)
  expect(desktop).toBe('0105-05')
  expect(suggestWorktreeName([first, second, first.path, second.path], retired)).toBe(desktop)
})
