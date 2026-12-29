// The answers the late-loading settings page fixtures give, shared by the fixtures that open these
// sections: the MCP servers page, the CLI install status, and a bot's skills.
import { stubBots } from '../../component-fixtures/fixture-bots'
import type { Bot } from '../../../../shared/bot-types'
import type { McpServer } from '../../../../shared/mcp-servers/mcp-servers'
import { stubApi } from './settings-async-page-fixtures'

const mcpServer = {
  transport: 'http',
  remote: true,
  agentsOff: [],
  workspaces: { later: true, on: [], off: [] },
  sharedProcess: false
} satisfies Omit<McpServer, 'id' | 'name' | 'detail'>

/** The MCP servers page's reads: two servers of the host's own, and one found in an agent's file. */
export function stubMcpServers(): void {
  stubBots([], undefined, {
    results: {
      'mcpServers.list': {
        servers: [
          { ...mcpServer, id: 's1', name: 'Docs', detail: 'https://docs.example.test/mcp' },
          { ...mcpServer, id: 's2', name: 'Tracker', detail: 'https://tracker.example.test/mcp' }
        ],
        agentFiles: {}
      },
      'mcpServers.discover': {
        servers: [
          {
            key: 'd1',
            name: 'Files',
            detail: 'npx files-mcp',
            transport: 'command',
            agents: ['claude'],
            files: ['/home/fixture/.claude.json'],
            projectNames: [],
            movable: true
          }
        ]
      },
      'mcpServers.problems': { problems: {} }
    }
  })
}

/** The CLI install status: installed, on PATH, from this app. */
export function stubInstalledCli(): void {
  stubApi('cli', {
    getInstallStatus: async () => ({
      platform: 'darwin',
      commandName: 'knotport',
      commandPath: '/usr/local/bin/knotport',
      pathDirectory: '/usr/local/bin',
      pathConfigured: true,
      launcherPath: '/Applications/Knotport.app/Contents/Resources/bin/knotport',
      installMethod: 'symlink',
      supported: true,
      state: 'installed',
      currentTarget: '/Applications/Knotport.app/Contents/Resources/bin/knotport',
      unsupportedReason: null,
      detail: null
    })
  })
}

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a fixture bot with only the fields the skills page reads.
export const skillsBot = {
  id: 'bot-1',
  hostId: 'local',
  name: 'Mara',
  agent: 'claude',
  folderWorkspaceId: 'bot-1',
  skillProjects: ['repo-1']
} as unknown as Bot & { hostId: 'local' }

/** The skills a bot loads: one of its own, and two from its linked project. */
export function stubBotSkills(): void {
  stubBots([skillsBot], undefined, {
    results: {
      'bots.skillProjects.scan': {
        projects: [
          {
            repoId: 'repo-1',
            name: 'website',
            status: 'local',
            skillsDir: '/home/fixture/website/.claude/skills',
            skills: [
              { name: 'release', description: 'Cut a release.' },
              { name: 'review', description: null }
            ]
          }
        ],
        own: {
          skillsDir: '/home/fixture/bots/mara/skills',
          skills: [{ name: 'notes', description: 'Keep notes.', folder: 'notes' }],
          agentOnly: []
        }
      }
    }
  })
}
