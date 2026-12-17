import { expect, it } from 'vitest'
import { AgentRunFrozenIdentityWire } from '../../shared/conversations/agent-run-wire'
import { claudeBotSessionOptions } from '../claude/structured/launch/claude-bot-session-options'
import { SessionMcpTools } from '../mcp-servers/session-mcp-tools'
import { BOT_KNOTPORT_CLI, botRulesBlock, buildBotPreamble } from './bot-preamble'
import { resolveTurnToolPolicy } from './shared-groups/non-owner-tool-policy'

const instructions = async () =>
  buildBotPreamble({ name: 'Superagent', agent: 'claude', soul: null, memory: null })

it('teaches owner chats and running bots how to find the browser without a browser MCP server', async () => {
  const tools = await SessionMcpTools.for(
    { grant: async () => ({ origin: 'http://localhost', token: 'fixture' }) },
    { bot: { botId: 'bot-owner', folder: '/bot-home' }, agent: 'claude' },
    {}
  )
  const options = await claudeBotSessionOptions({ instructions }, [], tools, { mcpConfig: false })
  expect(options.strictMcpConfig).toBe(true)
  expect(options.mcpServers).toBeUndefined()
  expect(options.tools).toBeUndefined()
  const guide = `${BOT_KNOTPORT_CLI} skills get knotport-cli --reference browser`
  expect(options.systemPrompt).toMatchObject({ append: expect.stringContaining(guide) })
  const rules = botRulesBlock('claude')
  for (const command of [
    guide,
    'tab list',
    'tab create',
    'snapshot --page',
    'computer permissions'
  ]) {
    expect(rules).toContain(command)
  }
  expect(rules).toContain('own profile')
  expect(rules).toContain('sign in')
  expect(rules).toContain('no Computer Use permissions')
  expect(rules).toContain('Accessibility for control and Screen Recording for screenshots')
})

it.each(['look-around', 'reply-only', 'confined'] as const)(
  'keeps browser commands blocked in a %s launch even with the bot instructions',
  async (mode) => {
    const restriction =
      mode === 'confined'
        ? {
            confinedPolicy: resolveTurnToolPolicy(
              AgentRunFrozenIdentityWire.parse({
                conversation_id: '0193a600-1122-7000-8abc-001122334455',
                trigger_message_id: '0193a601-2200-7000-9001-aabbccddeeff',
                trigger_message_sequence: 1,
                bot_id: 'bot_test',
                owner_account_id: 'acct_11111111111111111111111111111111',
                requester_account_id: 'acct_22222222222222222222222222222222',
                is_owner_request: false,
                trigger_kind: 'mention'
              })
            )
          }
        : { readOnly: mode }
    const options = await claudeBotSessionOptions(
      { instructions, ...restriction },
      [],
      SessionMcpTools.none,
      { mcpConfig: false }
    )
    if (mode !== 'look-around') {
      expect(options.tools).toEqual([])
      expect(options.strictMcpConfig).toBe(true)
    }
    const hook = options.hooks?.PreToolUse?.[0]?.hooks[0]
    const result = await hook?.(
      {
        session_id: 'test',
        transcript_path: '',
        cwd: '/bot-home',
        hook_event_name: 'PreToolUse',
        tool_use_id: 'test',
        tool_name: 'Bash',
        tool_input: { command: 'knotport tab create --url https://example.com' }
      },
      'test',
      { signal: new AbortController().signal }
    )
    expect(result).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny' } })
  }
)
