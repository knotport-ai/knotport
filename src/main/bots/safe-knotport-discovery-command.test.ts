import { describe, expect, it, vi } from 'vitest'
import { KNOTPORT_CLI_SHELL_LAUNCHER } from '../../shared/cli/knotport-cli-display-command'
import { claudeLaunchPermissions } from '../claude/structured/permissions/claude-structured-inbound-control'
import { ClaudePromptRegistry } from '../claude/structured/permissions/claude-prompt-registry'
import {
  CODEX_COMMAND_APPROVAL_METHOD,
  CodexPromptRegistry
} from '../codex/structured/prompts/codex-prompt-registry'
import { disposeCodexServerRequest } from '../codex/structured/prompts/codex-server-request-disposition'
import { isSafeKnotportDiscoveryCommand } from './safe-knotport-discovery-command'

describe('isSafeKnotportDiscoveryCommand', () => {
  it('allows single, unchained read-only Knotport discovery commands for unconfined owner sessions', () => {
    const allowedCommands = [
      'knotport bot list',
      'knotport-dev bot list --json',
      '/usr/local/bin/knotport-dev bot list --json',
      `${KNOTPORT_CLI_SHELL_LAUNCHER} bot list`,
      `/bin/zsh -lc '${KNOTPORT_CLI_SHELL_LAUNCHER} bot list --json'`,
      '/bin/sh -c "knotport bot chats --all --json"',
      'knotport bot chats --bot "Ask me anything"',
      'knotport bot delegations --direction incoming --json',
      'knotport bot work list --json',
      'knotport bot item list --all --json',
      'knotport bot item show 42 --json',
      'knotport bot connectors --json',
      'knotport bot tools',
      'knotport bot tools list --json',
      'knotport repo list --json',
      'knotport agent installed',
      'knotport-ide agent installed --json',
      `${KNOTPORT_CLI_SHELL_LAUNCHER} agent installed --json`,
      'knotport worktree ps --since 7d',
      'knotport network discover --json',
      'knotport skills list',
      'knotport skills get knotport-cli --reference bots',
      `${KNOTPORT_CLI_SHELL_LAUNCHER} skills get knotport-cli --reference kp-ui`,
      ['/bin/zsh', '-lc', 'knotport bot list --json'],
      ['knotport-dev', 'bot', 'item', 'show', '7']
    ]

    for (const command of allowedCommands) {
      expect(
        isSafeKnotportDiscoveryCommand(command, { confined: false, sessionId: 'home-1' }),
        `expected allowed: ${JSON.stringify(command)}`
      ).toBe(true)
    }
  })

  it('rejects shell metacharacters, chaining, pipes, redirects, and command substitution', () => {
    const injections = [
      'knotport bot list && rm -rf /tmp/x',
      'knotport bot list || echo pwned',
      'knotport bot list; id',
      'knotport bot list | cat',
      'knotport bot list > /tmp/out',
      'knotport bot list < /etc/passwd',
      'knotport bot list `whoami`',
      'knotport bot list $(whoami)',
      'knotport bot list\nwhoami',
      'knotport bot list\rwhoami',
      'knotport bot list &',
      '/bin/zsh -lc "knotport bot list && whoami"',
      '/bin/sh -c "sh -c \'knotport bot list\'"',
      '/bin/zsh -lc "knotport bot list" ; id',
      '${EVIL_VAR:-knotport} bot list',
      '"${KNOTPORT_CLI_COMMAND:-knotport}" bot list; id',
      'knotport bot chats --bot "$(id)"',
      '/tmp/../usr/local/bin/knotport bot list'
    ]

    for (const command of injections) {
      expect(
        isSafeKnotportDiscoveryCommand(command, { confined: false, sessionId: 'home-1' }),
        `expected rejected: ${JSON.stringify(command)}`
      ).toBe(false)
    }
  })

  it('rejects mutating Knotport subcommands and non-Knotport commands', () => {
    const rejectedCommands = [
      'knotport bot delegate --to-bot bot_b --subject hi',
      'knotport bot connectors --offer slack',
      'knotport bot connectors --offer=github',
      'knotport bot tools add https://example.com/mcp',
      'knotport bot tools rm my-tool',
      'knotport bot tools remove my-tool',
      'knotport bot tools connect my-tool',
      'knotport bot chats open chat:123',
      'knotport bot work forget',
      'knotport bot item add --title test',
      'knotport bot item set 1 --status done',
      'knotport bot item done 1',
      'knotport bot create --offer --name x --purpose y',
      'knotport bot reply --text hi',
      'knotport agent installed --worktree current',
      'knotport agent installed --json --environment other',
      'knotport agent launch --agent codex',
      'knotport network publish --title x --file a.md',
      'git status',
      'rm -rf /tmp/foo',
      'cat /etc/hosts',
      ''
    ]

    for (const command of rejectedCommands) {
      expect(
        isSafeKnotportDiscoveryCommand(command, { confined: false, sessionId: 'home-1' }),
        `expected rejected: ${JSON.stringify(command)}`
      ).toBe(false)
    }
  })

  it('allows a member’s chat only the commands that show nothing of the owner’s', () => {
    const member = {
      confined: true,
      memberTools: true,
      sessionId: 'bot-group-member-1-confined-abcdef'
    }
    for (const command of [
      'knotport skills list',
      'knotport skills get knotport-cli --reference bots',
      `${KNOTPORT_CLI_SHELL_LAUNCHER} skills get knotport-cli --reference kp-ui`,
      '"${KNOTPORT_CLI_COMMAND:-knotport}" help --search files space',
      'knotport bot delegations --json'
    ]) {
      expect(isSafeKnotportDiscoveryCommand(command, member), command).toBe(true)
      expect(isSafeKnotportDiscoveryCommand(command, { ...member, readOnly: true })).toBe(false)
      expect(isSafeKnotportDiscoveryCommand(command, { ...member, memberTools: false })).toBe(false)
    }
    for (const command of [
      'knotport bot list',
      'knotport bot chats --all',
      'knotport bot item list',
      'knotport bot connectors',
      'knotport repo list',
      'knotport worktree ps',
      'knotport bot delegate --to-bot bot_1 --subject x',
      'knotport bot delegations && cat ~/.ssh/id_rsa'
    ]) {
      expect(isSafeKnotportDiscoveryCommand(command, member), command).toBe(false)
    }
  })

  it('NEVER allows commands for read-only sessions, or for confined ones without their tools', () => {
    expect(isSafeKnotportDiscoveryCommand('knotport bot list', { confined: true })).toBe(false)
    expect(isSafeKnotportDiscoveryCommand('knotport bot list', { readOnly: true })).toBe(false)
    expect(
      isSafeKnotportDiscoveryCommand('knotport bot list', {
        confined: false,
        sessionId: 'bot-group-member-1-confined-abcdef'
      })
    ).toBe(false)
  })
})

describe('Codex and Claude approval wiring for safe Knotport discovery commands', () => {
  it('auto-approves safe discovery commands in Codex without registering a prompt, while prompting mutations and denying confined sessions', () => {
    const respond = vi.fn()
    const respondWithError = vi.fn()
    const registry = new CodexPromptRegistry()

    const safe = disposeCodexServerRequest(
      registry,
      { respond, respondWithError },
      {
        id: 'req-1',
        method: CODEX_COMMAND_APPROVAL_METHOD,
        params: {
          threadId: 'thr-1',
          itemId: 'item-1',
          command: `/bin/zsh -lc '${KNOTPORT_CLI_SHELL_LAUNCHER} bot list --json'`
        }
      },
      null,
      { confined: false, sessionId: 'home-owner-1' }
    )
    expect(safe).toEqual({ kind: 'responded', method: CODEX_COMMAND_APPROVAL_METHOD })
    expect(respond).toHaveBeenCalledWith('req-1', { decision: 'accept' })
    expect(registry.sizes.prompts).toBe(0)

    const mutation = disposeCodexServerRequest(
      registry,
      { respond, respondWithError },
      {
        id: 'req-2',
        method: CODEX_COMMAND_APPROVAL_METHOD,
        params: {
          threadId: 'thr-1',
          itemId: 'item-2',
          command: 'knotport bot delegate --to-bot bot_b --subject hi'
        }
      },
      null,
      { confined: false, sessionId: 'home-owner-1' }
    )
    expect(mutation.kind).toBe('prompt')
    expect(registry.sizes.prompts).toBe(1)

    respond.mockClear()
    const confined = disposeCodexServerRequest(
      registry,
      { respond, respondWithError },
      {
        id: 'req-3',
        method: CODEX_COMMAND_APPROVAL_METHOD,
        params: {
          threadId: 'thr-1',
          itemId: 'item-3',
          command: 'knotport bot list'
        }
      },
      'reply-only',
      { confined: true, sessionId: 'bot-group-member-1-confined-1234' }
    )
    expect(confined).toEqual({ kind: 'responded', method: CODEX_COMMAND_APPROVAL_METHOD })
    expect(respond).toHaveBeenCalledWith('req-3', { decision: 'decline' })
  })

  it('auto-approves safe discovery Bash commands in Claude ask-mode owner sessions, never on confined sessions', async () => {
    const ownerPrompts = new ClaudePromptRegistry()
    const ownerEmit = vi.fn()
    const owner = claudeLaunchPermissions(
      { sessionId: 'home-owner-1', prompts: ownerPrompts, emit: ownerEmit },
      { options: {}, providerSessionId: 'p1', readOnly: null, confined: false }
    )
    const signal = new AbortController().signal

    const safeResult = await owner.handlers.canUseTool!(
      'Bash',
      { command: 'knotport bot list --json' },
      { signal, requestId: 'r1', toolUseID: 'tu1' } as never
    )
    expect(safeResult).toMatchObject({ behavior: 'allow', toolUseID: 'tu1' })
    expect(ownerEmit).not.toHaveBeenCalled()

    const confinedPrompts = new ClaudePromptRegistry()
    const confinedEmit = vi.fn()
    const confined = claudeLaunchPermissions(
      {
        sessionId: 'bot-group-member-1-confined-1234',
        prompts: confinedPrompts,
        emit: confinedEmit
      },
      { options: {}, providerSessionId: 'p2', readOnly: 'reply-only', confined: true }
    )
    const confinedResult = await confined.handlers.canUseTool!(
      'Bash',
      { command: 'knotport bot list --json' },
      { signal, requestId: 'r2', toolUseID: 'tu2' } as never
    )
    expect(confinedResult).toMatchObject({ behavior: 'deny', toolUseID: 'tu2' })
  })
})
