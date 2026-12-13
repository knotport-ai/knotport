import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { BackgroundCommandOutputParams } from '../../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-params'
import { readBackgroundCommandOutput } from './structured-agent-session-background-command-output'

const dirs: string[] = []
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })))

/** A host whose journal holds one backgrounded Bash call, its reply and the task's row. */
function hostWith(file: string) {
  const blocks = [
    {
      type: 'tool-call',
      name: 'Bash',
      callId: 'call-1',
      input: { command: 'pnpm vitest --watch', run_in_background: true }
    },
    {
      type: 'tool-result',
      callId: 'call-1',
      output: `Command running in background with ID: task-1. Output is being written to: ${file}`
    },
    {
      type: 'background-task',
      taskId: 'task-1',
      kind: 'command',
      label: 'Tests',
      state: 'working',
      parentToolUseId: 'call-1'
    }
  ]
  const history = async () => ({
    ok: true,
    page: {
      items: [{ body: { kind: 'message', blocks } }],
      hasOlder: false,
      window: { oldest: null }
    }
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test double; supplies only the history read this path makes
  return { history } as never
}

describe('agentSession.backgroundCommandOutput', () => {
  it('reads the end of the file the journal names, and takes no path from the client', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bg-output-'))
    dirs.push(dir)
    const file = join(dir, 'task-1.output')
    writeFileSync(file, `${'x'.repeat(70 * 1024)}\npartial\nlast line\n`)
    const output = await readBackgroundCommandOutput(hostWith(file), 'session-a', 'task-1', 'linux')
    expect(output).toMatchObject({
      found: true,
      command: 'pnpm vitest --watch',
      outputFile: file,
      truncated: true
    })
    expect(output.text.endsWith('partial\nlast line')).toBe(true)
    expect(output.text.length).toBeLessThanOrEqual(64 * 1024)
    expect(
      BackgroundCommandOutputParams.safeParse({
        sessionId: 'session-a',
        taskId: 'task-1',
        outputFile: '/etc/hosts'
      }).success
    ).toBe(false)
  })
})
