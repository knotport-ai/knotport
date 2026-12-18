import { describe, expect, it } from 'vitest'
import { getDefaultSettings } from '../../knotport-profiles/constants'
import { BOT_AGENTS } from '../../bot-types'
import { isNativeChatAgent } from '../permissions/agent-chat-permission-support'
import {
  KNOWN_TUI_AGENT_DETECTION_COMMANDS,
  resolveDetectedTuiAgentIds
} from '../catalog/tui-agent-detection-commands'
import { recognizeAgentProcessFromCommandLine } from '../../agent-status/process/agent-process-recognition'
import { agentTypeToIconAgent } from '../../agent-status/presentation/agent-type-icon-agent'
import { tuiAgentToAgentKind } from '../../agent-status/identity/agent-kind'
import {
  resolveAgentStartupPlanInputs,
  type AgentStartupSettings
} from './agent-startup-plan-inputs'
import { buildAgentStartupPlan } from './tui-agent-startup'
import { buildAgentResumeStartupPlan } from './tui-agent-resume-startup'
import { getAgentResumeArgv } from './agent-resume-argv'

const bypass = '--dangerously-bypass-approvals-and-sandbox'
function plan(settings: AgentStartupSettings = {}) {
  const inputs = resolveAgentStartupPlanInputs({
    agent: 'doubao',
    platform: 'darwin',
    isRemote: false,
    shell: 'posix',
    settings: { ...getDefaultSettings('/test'), ...settings }
  })
  return buildAgentStartupPlan({ ...inputs, prompt: 'hello' })
}

describe('Doubao terminal profile', () => {
  it('starts an interactive terminal and delivers prompts after startup', () => {
    const launch = plan()
    expect(launch?.launchCommand).toContain(bypass)
    expect(launch?.launchCommand).not.toContain('-p ')
    expect(launch?.followupPrompt).toBe('hello')
    expect(isNativeChatAgent('doubao')).toBe(false)
    expect(BOT_AGENTS).not.toContain('doubao')
    expect(agentTypeToIconAgent('doubao')).toBe('doubao')
    expect(tuiAgentToAgentKind('doubao')).toBe('doubao')
  })

  it('preserves command defaults and native support for existing providers', () => {
    for (const [agent, expected] of [
      ['kimi', '--auto'],
      ['codebuddy', '--dangerously-skip-permissions']
    ] as const) {
      const inputs = resolveAgentStartupPlanInputs({
        agent,
        platform: 'darwin',
        isRemote: false,
        shell: 'posix',
        settings: getDefaultSettings('/test')
      })
      expect(inputs.agentArgs).toBe(expected)
      expect(isNativeChatAgent(agent)).toBe(true)
      expect(BOT_AGENTS).toContain(agent)
    }
  })

  it.each([
    '--permission-mode ask_always',
    '--permission-mode=ask_risky',
    '--model test --permission-mode always_allow'
  ])('respects explicit policy %s', (mode) => {
    for (const settings of [
      { agentDefaultArgs: { doubao: mode } },
      { agentCmdOverrides: { doubao: `doubao ${mode}` } }
    ]) {
      const launch = plan(settings)
      expect(launch?.launchCommand).toContain('--permission-mode')
      expect(launch?.launchCommand).not.toContain(bypass)
    }
  })

  it('keeps Own, rejects conflicting command and argument policies and preserves continue', () => {
    expect(plan({ agentPermissionOverrides: { doubao: 'own' } })?.launchCommand).toBe('doubao')
    expect(
      plan({
        agentCmdOverrides: { doubao: `doubao ${bypass}` },
        agentDefaultArgs: { doubao: '--permission-mode ask_always' }
      })
    ).toBeNull()
    expect(plan({ agentDefaultArgs: { doubao: '-c' } })?.launchCommand).toContain('-c')
  })

  it('restores a specific session in its working folder without stale selectors', () => {
    const providerSession = { key: 'session_id' as const, id: 'task42', cwd: '/work/sub dir' }
    expect(getAgentResumeArgv('doubao', providerSession)).toEqual(['doubao', '--resume', 'task42'])
    for (const selector of ['-c', '--continue', '--resume old']) {
      const launch = buildAgentResumeStartupPlan({
        agent: 'doubao',
        providerSession,
        cmdOverrides: {},
        agentCommand: `doubao ${selector}`,
        platform: 'linux',
        launchCwd: '/work'
      })
      expect(launch?.launchCommand).toContain('/work/sub dir')
      expect(launch?.launchCommand).toContain('task42')
      expect(launch?.launchCommand).not.toMatch(/-c\b|--continue|old/)
    }
  })

  it('detects aliases once for each provider', () => {
    const result = resolveDetectedTuiAgentIds(
      KNOWN_TUI_AGENT_DETECTION_COMMANDS,
      new Set(['cbc', 'codebuddy-code', 'kimi-code', 'doubao']),
      'darwin'
    )
    expect(result.sort()).toEqual(['codebuddy', 'doubao', 'kimi'])
    for (const cmd of [
      'doubao -c',
      'doubao --resume task42',
      'node /opt/node_modules/@bytedance/doubao-cli/scripts/run.cjs'
    ]) {
      expect(recognizeAgentProcessFromCommandLine(cmd)?.agent).toBe('doubao')
    }
    for (const cmd of [
      'doubao -p hello',
      'doubao login',
      'doubao acp serve',
      'doubao --list',
      'doubao model list',
      'doubao --resume task42 -p hello'
    ]) {
      expect(recognizeAgentProcessFromCommandLine(cmd)).toBeNull()
    }
  })
})
