import { describe, expect, it } from 'vitest'
import { repoMarkKey, resolveRepoMarkAppearances } from './repo-mark-appearance'

function repo(id: string, addedAt: number, extra: Record<string, unknown> = {}) {
  return { id, displayName: id, addedAt, badgeColor: '#737373', repoIcon: null, ...extra }
}

const markOf = (
  marks: ReturnType<typeof resolveRepoMarkAppearances>,
  id: string,
  addedAt: number
) => marks.get(repoMarkKey(repo(id, addedAt)))

describe('resolveRepoMarkAppearances', () => {
  it('shows a project with no icon its stored picture, on its own colour when it has one', () => {
    const marks = resolveRepoMarkAppearances([
      repo('site', 1, { picture: { seed: 'site-seed', icon: 'lightbulb' } }),
      repo('docs', 3, { badgeColor: '#ef4444', picture: { seed: 'docs-seed' } }),
      repo('unsaved', 4)
    ])
    expect(markOf(marks, 'site', 1)).toEqual({
      icon: { type: 'picture', seed: 'site-seed', icon: 'lightbulb', background: null },
      color: '#737373'
    })
    expect(markOf(marks, 'docs', 3)?.icon).toEqual({
      type: 'picture',
      seed: 'docs-seed',
      background: '#ef4444'
    })
    // Never from the name: a renamed project draws the same picture.
    expect(markOf(marks, 'unsaved', 4)?.icon).toEqual({
      type: 'picture',
      seed: 'unsaved',
      background: null
    })
  })

  it('skips colors a sibling picked explicitly, and leaves images out of color groups', () => {
    const avatar = { type: 'image', src: 'https://github.com/acme.png', source: 'github' }
    const code = { type: 'lucide', name: 'Code2' }
    const marks = resolveRepoMarkAppearances([
      repo('a', 1, { repoIcon: code }),
      repo('b', 2, { badgeColor: '#ef4444', repoIcon: code }),
      repo('c', 3, { repoIcon: code }),
      repo('d', 4, { repoIcon: avatar })
    ])
    expect(markOf(marks, 'a', 1)?.color).toBe('#f97316')
    expect(markOf(marks, 'c', 3)?.color).toBe('#eab308')
    expect(markOf(marks, 'd', 4)).toEqual({ icon: avatar, color: '#737373' })
  })

  it('never auto-colors icons grey', () => {
    const rocket = { type: 'lucide', name: 'Rocket' }
    const marks = resolveRepoMarkAppearances([repo('b', 2, { repoIcon: rocket })])
    expect(markOf(marks, 'b', 2)).toEqual({ icon: rocket, color: '#ef4444' })
  })
})
