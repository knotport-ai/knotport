import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentHookSource } from '../../../shared/agent-hook-listener/transport/agent-hook-relay'
import type { ConsensusChallenge } from '../../../shared/collab/consensus-ledger'
import { CollabScopedPause } from '../../collab/collab-scoped-pause'
import type { ScopeVerdict } from '../../people/private-copilot/private-copilot-conflict-evaluator'
import { setCollabHookPorts } from '../collab-hook-ports'
import {
  AGENT_TOOL_DECISION_HEADER,
  answerAgentToolPluginHooks,
  CLAUDE_PRE_TOOL_USE_DECISION
} from './agent-tool-plugin-hooks'

const PANE = 'pane-a'
const judgeScope = vi.fn(async (): Promise<ScopeVerdict | null> => 'in')
const onLateRefusal = vi.fn()

function hold(conflict: boolean): void {
  const pause = new CollabScopedPause({
    evaluator: { judgeScope },
    relativePath: (path) => (path.startsWith('/work/') ? path.slice('/work/'.length) : null),
    onLateRefusal,
    hookWaitMs: 20
  })
  if (conflict) {
    const party = (paneKey: string): ConsensusChallenge['parties'][0] => ({
      kind: 'signal',
      id: `s_${paneKey}`,
      label: paneKey,
      paneKey,
      address: `term_${paneKey}`,
      taskId: null,
      stance: 'It is 22 long'
    })
    pause.open({
      id: 'c_1',
      number: 7,
      challenge: {
        question: 'How long is a host id?',
        why: '',
        boundary: 'validation',
        proposal: null,
        parties: [party(PANE), party('pane-b')],
        refs: [],
        pairKey: 'pair',
        fingerprint: 'print'
      }
    })
  }
  setCollabHookPorts({ paneEnded: () => {}, checkWrite: (write) => pause.check(write) })
}

const call = (
  input: Record<string, unknown>,
  { source = 'claude', tool = 'Edit' }: { source?: AgentHookSource; tool?: string } = {}
) =>
  answerAgentToolPluginHooks(
    source,
    {
      payload: {
        hook_event_name: 'PreToolUse',
        tool_name: tool,
        tool_use_id: 'use_1',
        tool_input: input
      }
    },
    { [AGENT_TOOL_DECISION_HEADER]: CLAUDE_PRE_TOOL_USE_DECISION },
    { paneKey: PANE, worktreeId: 'r1::/work', hookEventName: 'PreToolUse' }
  )

const WRITE = { file_path: '/work/src/host-id.ts', old_string: 'a', new_string: 'b' }

afterEach(() => {
  setCollabHookPorts(null)
  vi.clearAllMocks()
  judgeScope.mockImplementation(async () => 'in')
})

describe('writes inside an open design conflict', () => {
  it('asks nobody about a write when nothing is in conflict', async () => {
    expect(await call(WRITE)).toBeNull()
    hold(false)
    expect(await call(WRITE)).toBeNull()
    expect(judgeScope).not.toHaveBeenCalled()
  })

  it('refuses a disputed file in the shape Claude Code reads, and asks about it once', async () => {
    hold(true)
    const answer = JSON.parse((await call(WRITE)) ?? '{}')
    expect(answer.hookSpecificOutput).toMatchObject({
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: expect.stringContaining('[knotport-consensus:#7]')
    })
    expect(await call(WRITE)).toContain('deny')
    expect(judgeScope).toHaveBeenCalledTimes(1)
  })

  it('never refuses a read, a command, a file outside the Project or another kind of agent', async () => {
    hold(true)
    expect(await call({ file_path: '/work/src/host-id.ts' }, { tool: 'Read' })).toBeNull()
    expect(await call({ command: 'echo 22 > src/host-id.ts' }, { tool: 'Bash' })).toBeNull()
    expect(await call({ ...WRITE, file_path: '/elsewhere/a.ts' })).toBeNull()
    expect(await call(WRITE, { source: 'codex' })).toBeNull()
    expect(judgeScope).not.toHaveBeenCalled()
  })

  it('lets a write through when the model is slow, and tells the agent once it knows', async () => {
    hold(true)
    let answer: (verdict: ScopeVerdict) => void = () => {}
    judgeScope.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    expect(await call(WRITE)).toBeNull()
    expect(onLateRefusal).not.toHaveBeenCalled()
    answer('in')
    await vi.waitFor(() =>
      expect(onLateRefusal).toHaveBeenCalledWith('term_pane-a', 7, 'How long is a host id?')
    )
    expect(await call(WRITE)).toContain('deny')
  })

  it('lets a write through when the model fails', async () => {
    hold(true)
    judgeScope.mockRejectedValue(new Error('no model'))
    expect(await call(WRITE)).toBeNull()
  })
})
