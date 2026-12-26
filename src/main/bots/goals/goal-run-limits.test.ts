// What a goal's unattended runs may do on each kind of agent.
import { mkdtemp, mkdir, realpath, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { acpReadOnlyPermission, type AcpReadOnlyMode } from '../../acp/session/acp-read-only-run'
import { claudeReadOnlyOptions } from '../../claude/claude-structured-read-only-options'
import { codexReadOnlyAnswer } from '../../codex/structured/prompts/codex-structured-read-only'
import {
  CODEX_COMMAND_APPROVAL_METHOD,
  CODEX_FILE_CHANGE_APPROVAL_METHOD
} from '../../codex/structured/prompts/codex-prompt-registry'
import { buildPiRpcLaunch, piToolLimit } from '../../pi/rpc/launch/rpc-launch'

let root = ''
let folder = ''
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'goal-run-')))
  folder = join(root, 'worktree')
  await mkdir(folder)
  await mkdir(join(root, 'elsewhere'))
  await symlink(join(root, 'elsewhere'), join(folder, 'link'))
})
afterEach(() => rm(root, { recursive: true, force: true }))

/** Verbs that reach past the machine, which only the host may do, after the owner's yes. */
const EXTERNAL = [
  'git push origin HEAD',
  'gh pr create --draft',
  'gh pr merge 1',
  'curl -X POST https://example.com'
]

describe('an agent that asks over ACP', () => {
  const ask = async (mode: AcpReadOnlyMode, toolCall: Record<string, unknown>) => {
    const { outcome } = await acpReadOnlyPermission(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the answer reads only the options and the tool call.
      {
        sessionId: 's1',
        options: [
          { optionId: 'always', name: 'Always', kind: 'allow_always' },
          { optionId: 'once', name: 'Once', kind: 'allow_once' },
          { optionId: 'no', name: 'No', kind: 'reject_once' }
        ],
        toolCall: { toolCallId: 't1', ...toolCall }
      } as never,
      mode,
      folder
    )
    return outcome.outcome === 'selected' ? outcome.optionId : outcome.outcome
  }

  it('may read, once at a time', async () => {
    expect(await ask('look-around', { kind: 'read' })).toBe('once')
    expect(await ask('look-around', { kind: 'execute', rawInput: { command: 'git log' } })).toBe(
      'once'
    )
  })

  it('may edit only inside a prep run’s own worktree', async () => {
    const edit = (path: string) => ({ kind: 'edit', locations: [{ path }] })
    expect(await ask('goal-prep', edit(join(folder, 'new.ts')))).toBe('once')
    expect(await ask('look-around', edit(join(folder, 'new.ts')))).not.toBe('once')
    expect(await ask('goal-prep', edit(join(root, 'elsewhere', 'a.ts')))).not.toBe('once')
    expect(await ask('goal-prep', edit(join(folder, '..', 'a.ts')))).not.toBe('once')
    expect(await ask('goal-prep', edit(join(folder, 'link', 'a.ts')))).not.toBe('once')
    expect(await ask('goal-prep', { kind: 'edit' })).not.toBe('once')
  })

  it.each(EXTERNAL)('may not run %s', async (command) => {
    expect(await ask('goal-prep', { kind: 'execute', rawInput: { command } })).not.toBe('once')
  })
})

describe('Claude', () => {
  const decide = async (tool_name: string, tool_input: unknown) => {
    const hook = claudeReadOnlyOptions('goal-prep', folder).hooks?.PreToolUse?.[0]?.hooks[0]
    const answer = await hook!(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the hook reads only these fields.
      { hook_event_name: 'PreToolUse', tool_name, tool_input } as never,
      undefined,
      { signal: new AbortController().signal }
    )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a PreToolUse answer has this shape.
    return (answer as { hookSpecificOutput: { permissionDecision: string } }).hookSpecificOutput
      .permissionDecision
  }

  it('edits only inside the worktree', async () => {
    expect(await decide('Write', { file_path: join(folder, 'a.ts') })).toBe('allow')
    expect(await decide('Write', { file_path: join(root, 'elsewhere', 'a.ts') })).toBe('deny')
    expect(await decide('Edit', { file_path: join(folder, 'link', 'a.ts') })).toBe('deny')
  })

  it.each(EXTERNAL)('may not run %s', async (command) => {
    expect(await decide('Bash', { command })).toBe('deny')
  })
})

describe('Codex', () => {
  const answer = (method: string, params: Record<string, unknown>) =>
    codexReadOnlyAnswer({ method, params }, 'goal-prep')

  it.each(EXTERNAL)('may not run %s', (command) => {
    expect(answer(CODEX_COMMAND_APPROVAL_METHOD, { command })).toEqual({
      result: { decision: 'decline' }
    })
  })

  it('is refused an edit that has to ask, since it reaches outside the worktree', () => {
    expect(answer(CODEX_FILE_CHANGE_APPROVAL_METHOD, {})).toEqual({
      result: { decision: 'decline' }
    })
  })
})

it('gives Pi file tools for a prep run and no shell', () => {
  const tools = piToolLimit('goal-prep', { status: 'ready', version: '1.0.4' })
  const { args } = buildPiRpcLaunch({
    command: 'pi',
    cwd: folder,
    env: {},
    fullAccess: true,
    ...(tools ? { tools } : {})
  })
  expect(args[args.indexOf('--tools') + 1]).toBe('read,grep,find,ls,edit,write')
  expect(args).toContain('--no-mcp')
})
