import { afterEach, expect, it, vi } from 'vitest'
import { setCollabHookPorts } from '../../../agent-hooks/collab-hook-ports'
import { createClaudeConsensusPreToolUseHook } from './claude-consensus-hook'

const checkWrite = vi.fn(async (): Promise<string | null> => null)
const ask = () =>
  createClaudeConsensusPreToolUseHook('session_1')(
    {
      hook_event_name: 'PreToolUse',
      tool_name: 'Edit',
      tool_input: { file_path: '/work/a.ts', new_string: 'b' },
      tool_use_id: 'use_1',
      session_id: 'provider_1',
      transcript_path: '',
      cwd: '/work'
    },
    'use_1',
    { signal: new AbortController().signal }
  )

afterEach(() => setCollabHookPorts(null))

it('asks about a chat write as the pane its signals carry, and refuses only a disputed one', async () => {
  expect(await ask()).toEqual({})
  setCollabHookPorts({ paneEnded: () => {}, checkWrite, paneOfSession: () => null })
  expect(await ask()).toEqual({})
  expect(checkWrite).not.toHaveBeenCalled()

  const pane = { paneKey: 'chat:session_1', worktreeId: 'r1::/work' }
  setCollabHookPorts({ paneEnded: () => {}, checkWrite, paneOfSession: () => pane })
  expect(await ask()).toEqual({})
  expect(checkWrite).toHaveBeenCalledWith({
    ...pane,
    toolInput: { file_path: '/work/a.ts', new_string: 'b' }
  })
  checkWrite.mockResolvedValue('[knotport-consensus:#3] wait')
  expect(await ask()).toEqual({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: '[knotport-consensus:#3] wait'
    }
  })
})
