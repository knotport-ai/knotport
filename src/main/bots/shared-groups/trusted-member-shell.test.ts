// What someone the owner marked "Always trust" may have a bot run without a card, through the real Claude
// and Codex request paths. The guard here is a stand-in; `execpolicy/member_tests.rs` tests its rules.
import { chmod, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ClaudePromptRegistry } from '../../claude/structured/permissions/claude-prompt-registry'
import { claudeLaunchPermissions } from '../../claude/structured/permissions/claude-structured-inbound-control'
import {
  CODEX_COMMAND_APPROVAL_METHOD,
  CodexPromptRegistry
} from '../../codex/structured/prompts/codex-prompt-registry'
import { deliverCodexServerRequest } from '../../codex/structured/session-lifecycle/codex-structured-provider-events'
import type { CodexSession } from '../../codex/structured/session-lifecycle/codex-structured-session-state'
import { isTrustedMemberShellCommand } from './trusted-member-shell'

const SESSION = 'member-1-confined-abc'
let folder = ''

/** Answers as the guard does: asks for anything naming a secret, and says whether its member rules ran. */
async function installGuard(memberRules = true): Promise<void> {
  const guard = join(folder, 'guard')
  const answer = (decision: string) =>
    JSON.stringify({
      decision,
      parsed_commands: [],
      ...(memberRules ? { member_rules: true } : {})
    })
  await writeFile(
    guard,
    `#!/bin/sh
case "$5" in *'"acts_for":"non_owner"'*) ;; *) echo '${answer('deny')}'; exit 0;; esac
case "$3" in *secret*) echo '${answer('require_owner_approval')}';; *) echo '${answer('allow_silently')}';; esac
`
  )
  await chmod(guard, 0o755)
  vi.stubEnv('KNOTPORT_GUARD_BIN', guard)
}

beforeEach(async () => {
  folder = await realpath(await mkdtemp(join(tmpdir(), 'trusted-shell-')))
  await installGuard()
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(folder, { recursive: true, force: true })
})

describe.skipIf(process.platform === 'win32')('isTrustedMemberShellCommand', () => {
  const runs = (command: unknown, at: () => string | null = () => folder) =>
    isTrustedMemberShellCommand(command, at, SESSION)

  it('runs what the guard clears, and nothing it stops', async () => {
    expect(await runs('python3 analyze.py')).toBe(true)
    expect(await runs('cat ~/secret')).toBe(false)
    expect(await runs('  ')).toBe(false)
    expect(await runs(['ls'])).toBe(false)
  })

  it('asks when the guard is missing or knows no rules for members', async () => {
    await installGuard(false)
    expect(await runs('ls')).toBe(false)
    expect(
      await isTrustedMemberShellCommand('ls', () => folder, SESSION, { binaryPath: null })
    ).toBe(false)
  })

  it('asks once the trust ends, even while a command is being checked', async () => {
    expect(await runs('ls', () => null)).toBe(false)
    let reads = 0
    expect(await runs('ls', () => (reads++ === 0 ? folder : null))).toBe(false)
  })
})

describe.skipIf(process.platform === 'win32')('a Claude chat held to a trusted member', () => {
  function chat(trustedCommandFolder?: () => string | null) {
    const emit = vi.fn()
    const { handlers } = claudeLaunchPermissions(
      { sessionId: SESSION, prompts: new ClaudePromptRegistry(), emit },
      {
        options: {},
        providerSessionId: 'p1',
        readOnly: null,
        confined: true,
        conversationEditFolder: () => folder,
        trustedCommandFolder
      }
    )
    const ask = (input: Record<string, unknown>, id: string, tool = 'Bash') =>
      handlers.canUseTool!(tool, input, {
        signal: new AbortController().signal,
        toolUseID: id,
        requestId: id
      })
    return { emit, ask }
  }

  it('runs ordinary commands without a card, and still asks for the rest', async () => {
    const { ask, emit } = chat(() => folder)
    await expect(ask({ command: 'node report.js' }, 't1')).resolves.toMatchObject({
      behavior: 'allow',
      updatedInput: { command: 'node report.js' }
    })
    expect(emit).not.toHaveBeenCalled()
    void ask({ command: 'cat secret' }, 't2')
    void ask({ command: 'ls', dangerouslyDisableSandbox: true }, 't3')
    void ask({ command: 'ls' }, 't4', 'mcp__mail__send')
    await vi.waitFor(() => expect(emit).toHaveBeenCalledTimes(3))
  })

  it('asks for each command where the bot asks, or the member is not trusted', async () => {
    for (const trustedFolder of [undefined, () => null]) {
      const { ask, emit } = chat(trustedFolder)
      void ask({ command: 'node report.js' }, 't1')
      await vi.waitFor(() => expect(emit).toHaveBeenCalledTimes(1))
    }
  })
})

describe.skipIf(process.platform === 'win32')('a Codex chat held to a trusted member', () => {
  function chat(overrides: object = {}) {
    const connection = { respond: vi.fn(), respondWithError: vi.fn() }
    const emit = vi.fn((_session: CodexSession, _event: { type: string }) => ({
      accepted: true as const
    }))
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the path reads only these members.
    const session = {
      connection,
      prompts: new CodexPromptRegistry(),
      threadId: 'thread-1',
      confined: true,
      permissions: { conversationEditFolder: () => folder, trustedCommandFolder: () => folder },
      ...overrides
    } as unknown as CodexSession
    const ask = (params: Record<string, unknown>) =>
      deliverCodexServerRequest(
        SESSION,
        session,
        {
          id: 7,
          method: CODEX_COMMAND_APPROVAL_METHOD,
          params: { threadId: 'thread-1', turnId: 'turn-1', itemId: 'item-1', ...params }
        },
        emit
      )
    return { ask, emit, session, connection }
  }

  it('accepts an ordinary command, and hands anything further to the owner', async () => {
    const run = chat()
    run.ask({ command: 'node report.js', cwd: folder })
    await vi.waitFor(() =>
      expect(run.connection.respond).toHaveBeenCalledWith(7, { decision: 'accept' })
    )
    for (const params of [
      { command: 'cat secret', cwd: folder },
      { command: 'ls', cwd: '/' },
      { command: 'ls', cwd: folder, additionalPermissions: { network: { enabled: true } } }
    ]) {
      const { ask, emit, connection } = chat()
      ask(params)
      await vi.waitFor(() => expect(emit).toHaveBeenCalledTimes(1))
      expect(emit.mock.calls[0][1].type).toBe('prompt')
      expect(connection.respond).not.toHaveBeenCalled()
    }
  })

  it('answers nothing for a chat that ended meanwhile', async () => {
    const { ask, emit, session, connection } = chat()
    ask({ command: 'ls', cwd: folder })
    session.ended = true
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(emit).not.toHaveBeenCalled()
    expect(connection.respond).not.toHaveBeenCalled()
  })
})
