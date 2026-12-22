import { describe, expect, it } from 'vitest'
import { collabRelativePath, redactCollabText, relativizeCollabRefs } from './collab-redaction'

const roots = {
  homeDir: '/home/sam',
  repoRoots: ['/home/sam/code/app', '/home/sam/code/app/worktrees/one']
}

describe('redactCollabText', () => {
  it('removes token-like text', () => {
    const token = `ghp_${'a'.repeat(30)}`
    expect(redactCollabText(`Using ${token} for the relay`, roots)).not.toContain(token)
  })

  it('writes repository paths relative and home paths with a tilde', () => {
    expect(
      redactCollabText(
        'Editing /home/sam/code/app/worktrees/one/src/a.ts, notes in /home/sam/notes.md',
        roots
      )
    ).toBe('Editing src/a.ts, notes in ~/notes.md')
  })

  it('leaves a folder that only starts with the same name alone', () => {
    expect(redactCollabText('/home/samuel/x', roots)).toBe('/home/samuel/x')
  })

  it('handles Windows paths with either separator', () => {
    const windows = { homeDir: 'C:\\Users\\sam', repoRoots: ['C:\\Users\\sam\\app'] }
    expect(redactCollabText('see c:\\users\\sam\\app\\src\\a.ts and C:/Users/sam/x', windows)).toBe(
      'see src\\a.ts and ~/x'
    )
  })
})

describe('repository references', () => {
  it('keeps files in the repository and drops the rest', () => {
    expect(
      relativizeCollabRefs(
        ['/home/sam/code/app/src/a.ts', '/etc/hosts', '../outside.ts', 'src/a.ts', '~/x'],
        roots
      )
    ).toEqual(['src/a.ts'])
  })

  it('resolves dot segments without leaving the repository', () => {
    expect(collabRelativePath('/home/sam/code/app/src/../lib/a.ts', roots)).toBe('lib/a.ts')
    expect(collabRelativePath('/home/sam/code/app/../../x', roots)).toBeNull()
  })
})
