import { describe, expect, it } from 'vitest'
import { sanitizeWorktreeBranchName, sanitizeWorktreeName } from './worktree-name-sanitization'

describe('worktree naming', () => {
  it.each([
    ['Review startup', 'Review-startup'],
    ['修复 工作区', '修复-工作区'],
    ['修复 👩🏽‍💻 工作区', '修复-工作区'],
    ['🏳️‍🌈 1️⃣', 'workspace'],
    [' .. / - ', 'workspace'],
    ['', 'workspace']
  ])('sanitizes %j as %j', (input, expected) => {
    expect(sanitizeWorktreeName(input)).toBe(expected)
    expect(sanitizeWorktreeBranchName(input)).toBe(expected)
  })

  it('keeps branch path segments and escapes Windows device names', () => {
    expect(sanitizeWorktreeBranchName('功能/验证', 'win32')).toBe('功能/验证')
    expect(sanitizeWorktreeName('功能/验证', 'win32')).toBe('功能-验证')
    expect(sanitizeWorktreeName('CON', 'win32')).toBe('_CON')
  })
})
