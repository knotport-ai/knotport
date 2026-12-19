import { describe, expect, it } from 'vitest'
import type { RuntimePtyWorktreeRecord } from '../../../terminal/records/runtime-terminal-state-records'
import { resolveRuntimeTerminalOrchestrationCliTarget } from './orchestration-cli-command'

function targetFor(pty: Pick<RuntimePtyWorktreeRecord, 'connectionId' | 'isWsl'> | null) {
  return resolveRuntimeTerminalOrchestrationCliTarget('term_1', {
    resolvePtyId: () => (pty ? 'pty_1' : null),
    getPty: () =>
      pty
        ? // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the resolver reads only connectionId, isWsl, worktreeId and the agent fields
          ({ ...pty, ptyId: 'pty_1', worktreeId: 'repo::/tmp/wt' } as RuntimePtyWorktreeRecord)
        : undefined,
    getProjectRuntime: () => undefined
  })
}

describe('orchestration CLI target paste OS', () => {
  it('marks a pane on an SSH host, whose OS Knotport does not know', () => {
    expect(targetFor({ connectionId: 'ssh-1', isWsl: false }).pasteTargetOsUnknown).toBe(true)
  })

  it('marks an unresolved pane, and leaves a local one to this host platform', () => {
    expect(targetFor(null).pasteTargetOsUnknown).toBe(true)
    expect(targetFor({ connectionId: null, isWsl: false }).pasteTargetOsUnknown).toBeUndefined()
  })
})
