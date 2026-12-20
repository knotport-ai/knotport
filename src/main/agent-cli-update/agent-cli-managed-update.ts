import { access, constants } from 'node:fs/promises'
import { join } from 'node:path'
import type { AgentCliUpdateAgent } from '../../shared/agent-launch/installation/agent-cli-update'
import { buildShellCommandFromArgv } from '../../shared/agent-launch/startup/tui-agent-startup-shell'
import {
  agentCliUpdateDefinition,
  homebrewReleaseSource,
  npmGlobalInstall,
  type AgentCliUpdatePlan
} from './agent-cli-update-agents'
import type { AgentCliReleaseSource } from './agent-cli-latest-release'
import type { OwnAgentCli } from './agent-cli-own-install'

// These casks install a binary only. Desktop apps and installer packages may require prompts
// or stop a running application, so they stay in the terminal flow.
const BINARY_CASKS: Partial<Record<AgentCliUpdateAgent, readonly string[]>> = {
  claude: ['claude-code', 'claude-code@latest'],
  codex: ['codex'],
  copilot: ['copilot-cli', 'copilot-cli@prerelease'],
  antigravity: ['antigravity-cli']
}
const BREW_PACKAGE_NAMES: Partial<Record<AgentCliUpdateAgent, readonly string[]>> = {
  kimi: ['kimi-code'],
  goose: ['block-goose-cli', 'block-goose'],
  aug: ['auggie'],
  dsh: ['deepseek-harness', 'dsh'],
  opencode2: ['opencode', 'opencode2']
}
const NPM_PACKAGES: Partial<Record<AgentCliUpdateAgent, string>> = {
  claude: '@anthropic-ai/claude-code',
  codex: '@openai/codex'
}
const BREW_ENV = {
  NONINTERACTIVE: '1',
  HOMEBREW_NO_ASK: '1',
  HOMEBREW_NO_SUDO: '1',
  HOMEBREW_NO_INSTALL_CLEANUP: '1',
  HOMEBREW_NO_INSTALLED_DEPENDENTS_CHECK: '1',
  HOMEBREW_NO_UPGRADE_QUIT_CASKS: '1'
}

function npmSource(agent: AgentCliUpdateAgent, installed: string): string | undefined {
  const source = agentCliUpdateDefinition(agent).latest(installed)
  return source.kind === 'npm' ? source.package : NPM_PACKAGES[agent]
}

export function managedReleaseSource(
  agent: AgentCliUpdateAgent,
  installed: string,
  realPath: string
): AgentCliReleaseSource | null {
  const brew = homebrewReleaseSource(realPath)
  // A manager's keg can contain a shim for the CLI without owning the CLI's release.
  if (
    brew &&
    ((BREW_PACKAGE_NAMES[agent] ?? [agent]).includes(brew.keg) ||
      BINARY_CASKS[agent]?.includes(brew.keg))
  ) {
    return brew
  }
  const pkg = npmSource(agent, installed)
  return pkg && realPath.includes(`/lib/node_modules/${pkg}/`)
    ? { kind: 'npm', package: pkg }
    : null
}

async function canAccess(path: string, mode: number): Promise<boolean> {
  return access(path, mode).then(
    () => true,
    () => false
  )
}

/** Resolve the installed package's own manager and use argv for execution. The shell command is
 * only displayed or used when the user explicitly opens a terminal. */
export async function managedAgentCliUpdatePlan(
  agent: AgentCliUpdateAgent,
  realPath: string,
  source: AgentCliReleaseSource | null,
  latest: string | null
): Promise<AgentCliUpdatePlan | null> {
  if (source?.kind === 'homebrew' && /^[a-z0-9][a-z0-9_.@+-]*$/.test(source.keg)) {
    const kind = source.cask ? 'Caskroom' : 'Cellar'
    const args = ['upgrade', source.cask ? '--cask' : '--formula']
    if (source.cask && agent === 'copilot') {
      args.push('--greedy-auto-updates')
    }
    args.push(source.keg)
    const command = ['brew', ...args].join(' ')
    const prefixEnd = realPath.lastIndexOf(`/${kind}/${source.keg}/`)
    const prefix = prefixEnd > 0 ? realPath.slice(0, prefixEnd) : ''
    const program = join(prefix, 'bin', 'brew')
    if (
      prefix &&
      (!source.cask || BINARY_CASKS[agent]?.includes(source.keg)) &&
      (await canAccess(program, constants.X_OK)) &&
      (await canAccess(join(prefix, kind, source.keg), constants.W_OK))
    ) {
      return {
        runnable: true,
        args,
        manager: {
          program,
          command: buildShellCommandFromArgv([program, ...args], 'posix'),
          env: BREW_ENV
        }
      }
    }
    return { runnable: false, command }
  }
  if (source?.kind === 'npm') {
    const install = await npmGlobalInstall(realPath)
    const command = `npm install -g ${source.package}@latest`
    if (
      install?.pkg === source.package &&
      latest &&
      /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(latest) &&
      (await canAccess(join(install.prefix, 'bin'), constants.W_OK)) &&
      (await canAccess(join(install.dir, '..'), constants.W_OK))
    ) {
      const args = [
        'install',
        '-g',
        '--prefix',
        install.prefix,
        '--no-audit',
        '--no-fund',
        `${source.package}@${latest}`
      ]
      return {
        runnable: true,
        args,
        manager: {
          program: install.npm,
          command: buildShellCommandFromArgv([install.npm, ...args], 'posix'),
          env: { CI: '1' }
        }
      }
    }
    return { runnable: false, command }
  }
  return null
}

export async function resolveAgentCliUpdatePlan(
  agent: AgentCliUpdateAgent,
  cli: OwnAgentCli,
  version: string,
  latest: string | null
): Promise<AgentCliUpdatePlan> {
  const source = managedReleaseSource(agent, version, cli.realPath)
  return (
    (await managedAgentCliUpdatePlan(agent, cli.realPath, source, latest)) ??
    agentCliUpdateDefinition(agent).plan(version, cli.realPath, { program: cli.program, latest })
  )
}
