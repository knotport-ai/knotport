// The answers the late-loading settings page fixtures give, shared by the fixtures that open these
// sections: the MCP servers page, the CLI install status (on Windows with WSL too), and a bot's skills.
import { stubBots } from '../../component-fixtures/fixture-bots'
import type { Bot } from '../../../../shared/bot-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { McpServer } from '../../../../shared/mcp-servers/mcp-servers'
import { stubApi } from './settings-async-page-fixtures'

const mcpServer = {
  transport: 'http',
  remote: true,
  agentsOff: [],
  workspaces: { later: true, on: [], off: [] },
  sharedProcess: false
} satisfies Omit<McpServer, 'id' | 'name' | 'detail'>

/** Two servers that came with a plugin, listed with the host's own. */
const pluginServers: McpServer[] = [
  {
    ...mcpServer,
    id: 'p1',
    name: 'Notes',
    detail: 'https://notes.example.test/mcp',
    plugin: { key: 'notes', name: 'Notes plugin' }
  },
  {
    ...mcpServer,
    id: 'p2',
    name: 'Planner',
    detail: 'https://planner.example.test/mcp',
    plugin: { key: 'planner', name: 'Planner plugin' }
  }
]

/**
 * The MCP servers page's reads: two servers of the host's own, and one found in an agent's file; with
 * `plugins`, two more from plugins.
 */
export function stubMcpServers({ plugins = false }: { plugins?: boolean } = {}): void {
  stubBots([], undefined, {
    results: {
      'mcpServers.list': {
        servers: [
          { ...mcpServer, id: 's1', name: 'Docs', detail: 'https://docs.example.test/mcp' },
          { ...mcpServer, id: 's2', name: 'Tracker', detail: 'https://tracker.example.test/mcp' },
          ...(plugins ? pluginServers : [])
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

/** The CLI installed on Windows, with a WSL distro whose own registration answers as well. */
export function stubWindowsCli(): void {
  stubInstalledCli()
  stubApi('cli', {
    getWslInstallStatus: async () => ({
      platform: 'linux',
      commandName: 'knotport-ide',
      commandPath: '/home/mara/.local/bin/knotport-ide',
      pathDirectory: '/home/mara/.local/bin',
      pathConfigured: true,
      launcherPath: null,
      installMethod: 'wrapper',
      supported: true,
      state: 'installed',
      currentTarget: null,
      unsupportedReason: null,
      detail: null
    })
  })
  stubApi('wsl', { isAvailable: async () => true, listDistros: async () => ['Ubuntu'] })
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

/** Three projects on this computer, the first of them the one the fixture bot links. */
export const skillRepos: Repo[] = [
  {
    id: 'repo-1',
    path: '/home/fixture/website',
    displayName: 'website',
    badgeColor: '',
    addedAt: 1
  },
  {
    id: 'repo-2',
    path: '/home/fixture/handbook',
    displayName: 'handbook',
    badgeColor: '',
    addedAt: 2
  },
  { id: 'repo-3', path: '/srv/fixture/archive', displayName: 'archive', badgeColor: '', addedAt: 3 }
]

/**
 * The skills a bot loads: one of its own, and two from its linked project; with `everyProject`, the
 * other two of `skillRepos` as well, one without skills and one on another host.
 */
export function stubBotSkills({ everyProject = false }: { everyProject?: boolean } = {}): void {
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
          },
          ...(everyProject
            ? [
                {
                  repoId: 'repo-2',
                  name: 'handbook',
                  status: 'local',
                  skillsDir: null,
                  skills: []
                },
                {
                  repoId: 'repo-3',
                  name: 'archive',
                  status: 'remote',
                  skillsDir: null,
                  skills: []
                }
              ]
            : [])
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
