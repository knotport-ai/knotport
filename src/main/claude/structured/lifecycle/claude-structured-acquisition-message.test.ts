import { expect, it, vi } from 'vitest'
import type { ClaudeStatusLineRateLimits } from '../../../../shared/agent-usage/rate-limits/claude-statusline-rate-limits'
import { withClaudeAcquisitionUsage } from './claude-structured-acquisition-message'

it("reports a chat's limit event as new as the response that carried it", () => {
  const report = vi.fn<(event: ClaudeStatusLineRateLimits) => void>()
  const launch = withClaudeAcquisitionUsage(
    {
      identity: {
        sessionId: 'chat-1',
        workspaceId: 'workspace-1',
        hostId: 'local',
        agent: 'claude',
        providerHandle: null
      },
      fence: 1,
      spawnToken: 'spawn-1',
      launch: {
        location: {
          executionHostId: 'local',
          wslDistro: null,
          workspaceId: 'workspace-1',
          workspaceKind: 'folder'
        },
        accountHome: { variable: 'CLAUDE_CONFIG_DIR', path: '/home/claude' }
      }
    },
    () => report,
    {
      pathToClaudeCodeExecutable: '/bin/claude',
      options: {},
      cwd: '/w',
      claudeConfigDir: '/home/claude',
      accountRecipe: { route: 'system', home: '/home/claude', configDir: null },
      providerSessionId: 'claude-session',
      resumeLeafUuid: null,
      resumesTranscript: false,
      cliFlag: async () => 'supported',
      continuesChain: false
    }
  )
  launch.reportUsage?.({
    type: 'rate_limit_event',
    session_id: 'claude-session',
    rate_limit_info: {
      unifiedWindows: { seven_day: { utilization: 0.03, resetsAt: 1_797_000_000 } }
    }
  })
  expect(report.mock.calls).toEqual([
    [
      {
        configDir: null,
        paneKey: 'chat-1',
        sessionId: 'claude-session',
        maxAgeMs: 0,
        fiveHour: null,
        sevenDay: { used_percentage: 3, resets_at: 1_797_000_000 }
      }
    ]
  ])
})
