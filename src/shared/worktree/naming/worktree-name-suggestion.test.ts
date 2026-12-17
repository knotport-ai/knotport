import { describe, expect, it } from 'vitest'
import {
  getClientWorktreeCreateCandidate,
  getGeneratedWorktreeCreateRetryCandidate
} from '../../new-workspace/worktree-create-retry-policy'
import { isGeneratedWorktreeName } from './generated-worktree-name'
import {
  addRetiredNames,
  createRetiredNameLookup,
  mergeRetiredNameRegistries
} from './retired-name-registry'
import { suggestWorktreeName } from './worktree-name-suggestion'

const today = new Date(2026, 11, 16, 23, 59)

describe('default worktree names', () => {
  it('uses the local calendar day and pads both fields', () => {
    expect(suggestWorktreeName([], [], new Date(2026, 0, 5))).toBe('0105-01')
    expect(suggestWorktreeName([], [], today)).toBe('1216-01')
    expect(suggestWorktreeName(['1216-01'], [], new Date(2026, 11, 17))).toBe('1217-01')
  })

  it('allocates the lowest available sequence through three digits', () => {
    const used = new Set<string>()
    for (let i = 1; i <= 101; i++) {
      const next = suggestWorktreeName(used, [], today)
      expect(next).toBe(`1216-${String(i).padStart(2, '0')}`)
      used.add(next)
    }
    used.delete('1216-09')
    expect(suggestWorktreeName(used, [], today)).toBe('1216-09')
  })

  it('reserves labels, slugs, directory basenames, branch leaves and retired names', () => {
    const rows = [
      { path: '/repo/1216-01/', displayName: ' 1216-02 ', branch: 'refs/heads/Team/1216-03' },
      { path: 'C:\\repo\\1216-04\\', name: '1216-05', slug: '1216-06' },
      { path: 'ssh://host/repo/1216-07', branch: 'refs/remotes/Origin/1216-08' },
      { path: '/repo/1216-11', displayName: '1215-10', branch: 'feature/1216-10-extra' }
    ]
    expect(suggestWorktreeName(rows, ['1216-09'], today)).toBe('1216-10')
  })

  it('keeps older profile watermarks independent from date IDs', () => {
    const older = { exhaustedTiers: 50, names: ['legacy'] }
    const merged = mergeRetiredNameRegistries(older, { exhaustedTiers: 0, names: ['1216-01'] })
    expect(createRetiredNameLookup(merged)(' LEGACY ')).toBe(true)
    expect(addRetiredNames(merged, ['1216-01'])).toBeNull()
    expect(suggestWorktreeName([], merged.names, today)).toBe('1216-02')
  })

  it.each(['0105-01', '0229-09', '1216-10', '1231-100'])('recognizes %s across days', (name) => {
    expect(isGeneratedWorktreeName(name)).toBe(true)
  })

  it.each([
    '0001-01',
    '0132-01',
    '0230-01',
    '0431-01',
    '1301-01',
    '1216-00',
    '1216-1',
    '1216-010',
    '1216-01-2',
    'topic/1216-01',
    'release'
  ])('rejects %s', (name) => {
    expect(isGeneratedWorktreeName(name)).toBe(false)
  })

  it('increments generated IDs while keeping explicit collision suffixes', () => {
    expect(getGeneratedWorktreeCreateRetryCandidate('1216-09', 1)).toBe('1216-10')
    expect(getGeneratedWorktreeCreateRetryCandidate('1216-99', 1)).toBe('1216-100')
    expect(getClientWorktreeCreateCandidate('1216-09', 1)).toBe('1216-09-2')
    expect(getGeneratedWorktreeCreateRetryCandidate('legacy', 1)).toBe('legacy-2')
  })
})
