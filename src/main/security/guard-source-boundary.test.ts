import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { expect, it } from 'vitest'

const MAIN = join(__dirname, '..')

const sources = new Map(
  readdirSync(MAIN, { recursive: true, withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() && entry.name.endsWith('.ts') && !/\.(test|test-\w+|d)\.ts$/.test(entry.name)
    )
    .map((entry) => join(entry.parentPath, entry.name))
    .map((path) => [relative(MAIN, path).replaceAll('\\', '/'), readFileSync(path, 'utf8')])
)

/** Files that load a module at run time. A type-only import starts nothing. */
function importersOf(module: string): string[] {
  const load = new RegExp(
    `(?:^|\\n)(?:import|export)(?! type\\b)[^;'"]*?from '[^']*/${module}'|import\\('[^']*/${module}(?:\\.js)?'\\)`
  )
  return [...sources].filter(([, text]) => load.test(text)).map(([path]) => path)
}

const usersOf = (pattern: RegExp): string[] =>
  [...sources].filter(([, text]) => pattern.test(text)).map(([path]) => path)

it('reads the main process sources', () => {
  expect(sources.size).toBeGreaterThan(1_000)
})

/**
 * A regular build starts every agent and helper directly. An addition here can put the guard back
 * in front of the owner or of a background probe: decide it with `launchNeedsWorkspaceGuard`, call
 * `prepareGuardForLaunch`, and cover the new path in packaged-launch-guard.test.ts.
 */
it.each([
  // Decides, prepares or demands the workspace guard.
  [
    'workspace-sandbox-guard',
    [
      'security/launch-guard-preparation.ts',
      'security/restricted-agent-spawn.ts',
      'security/restricted-workspace-policy.ts',
      'security/worker-terminal-sandbox.ts'
    ]
  ],
  ['restricted-agent-spawn', ['security/workspace-sandbox-spawn.ts']],
  // Runs the guard binary.
  [
    'knotport-guard-binary',
    [
      'security/egress-proxy-process.ts',
      'security/knotport-guard-bridge.ts',
      'security/workspace-sandbox-guard.ts'
    ]
  ],
  [
    'knotport-guard-bridge',
    [
      // Only skips an approval card for a trusted person's command; without the guard, the card shows.
      'bots/shared-groups/trusted-member-shell.ts',
      'security/github-broker-prewarm.ts',
      'security/restricted-agent-spawn.ts',
      'security/shell-command-guard.ts'
    ]
  ]
])('only the reviewed files load %s', (module, allowed) => {
  expect(importersOf(module).sort()).toEqual(allowed)
})

it('prepares the guard only through the shared rule', () => {
  expect(usersOf(/\bprepareWorkspaceSandbox\b/)).toEqual(
    expect.arrayContaining([
      'security/launch-guard-preparation.ts',
      'security/workspace-sandbox-guard.ts'
    ])
  )
  expect(usersOf(/\bprepareWorkspaceSandbox\b/)).toHaveLength(2)
  expect(usersOf(/\bresolveWorkspaceSandboxGuard\b/).sort()).toEqual([
    'security/restricted-agent-spawn.ts',
    'security/workspace-sandbox-guard.ts'
  ])
})

/** Usage, sign-in, git, GitHub, MCP, shell and voice helpers start their programs without this step. */
it('sends only agent processes through the launch policy', () => {
  const policy =
    /\b(?:wrap(?:AgentSpawn|ProviderProcessLaunch|WorkerTerminalCommand)WithWorkspaceSandbox|withOrchestrationWorkerTerminalSandbox)\b/
  expect(
    usersOf(policy)
      .filter((path) => !path.startsWith('security/'))
      .sort()
  ).toEqual([
    'acp/process/acp-agent-connection.ts',
    'acp/session/start/acp-structured-spawn.ts',
    'acp/shared-server/acp-shared-server-process.ts',
    'acp/shared-server/acp-shared-server-relay.ts',
    'claude/child-process/claude-agent-sdk-process-spawn.ts',
    'codex/app-server/codex-app-server-process.ts',
    'jsonl-rpc/agent-connection.ts',
    'runtime/session-lifecycle/projection/agent-session-resume-ownership.ts',
    'runtime/terminal/launch/runtime-agent-terminal-startup.ts',
    'runtime/workspaces/startup/runtime-worktree-agent-startup.ts'
  ])
})

it('decides the guard in one place, and never from whether the app is packaged', () => {
  const rule = sources.get('security/ordinary-owner-authority.ts')!
  expect(rule.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '')).not.toMatch(/isPackaged/)
  expect(sources.get('security/workspace-sandbox-spawn.ts')).toMatch(
    /if \(launchNeedsWorkspaceGuard\(input\)\) \{\s*return recordLaunchReadScope\(input, restrictedAgentSpawn\(/
  )
  expect(
    usersOf(/\bisPackaged(?:Desktop)?\(/).filter((path) => path.startsWith('security/'))
  ).toEqual(['security/workspace-sandbox-guard.ts'])
})

it('names an OS sandbox program only in the Linux setup check, which no launch waits for', () => {
  expect(usersOf(/['"`](?:\/usr\/bin\/)?(?:sandbox-exec|bwrap)['"`]/)).toEqual([
    'environment-doctor/environment-doctor-linux-sandbox.ts'
  ])
})
