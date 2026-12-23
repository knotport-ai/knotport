import { describe, expect, it } from 'vitest'
import { nativeChatApprovalArguments } from './native-chat-approval-plain-detail'

const read = (input: unknown) =>
  nativeChatApprovalArguments(JSON.stringify(input))?.map(({ name, value }) => ({ name, value }))

describe('nativeChatApprovalArguments', () => {
  it('names every argument in words and keeps its whole value', () => {
    expect(read({ file_path: '/srv/a.ts', replaceAll: false, apiURL: 'https://x.test' })).toEqual([
      { name: 'File path', value: '/srv/a.ts' },
      { name: 'Replace all', value: 'false' },
      { name: 'Api URL', value: 'https://x.test' }
    ])
  })

  it('drops nothing nested, empty or null', () => {
    expect(
      read({ edits: [{ old_string: 'a', new_string: '' }], tags: [], env: { TOKEN: null } })
    ).toEqual([
      { name: 'Edits · 1 · old string', value: 'a' },
      { name: 'Edits · 1 · new string', value: '""' },
      { name: 'Tags', value: '[]' },
      { name: 'Env · token', value: 'null' }
    ])
  })

  it('tells apart two keys that read as the same words', () => {
    const lines = nativeChatApprovalArguments('{"file_path":"/a","filePath":"/b"}') ?? []
    expect(lines.map((line) => line.value)).toEqual(['/a', '/b'])
    expect(new Set(lines.map((line) => line.path)).size).toBe(2)
  })

  it('leaves commands, diffs, lists and cut-off records as stored', () => {
    for (const detail of ['git push', '--- a\n+++ b', '[1,2]', '{"command":"rm', '{}']) {
      expect(nativeChatApprovalArguments(detail)).toBeNull()
    }
  })
})
