// How each agent's own CLI reports its version, where its releases are published, and how it updates.

import { access } from 'node:fs/promises'
import type { AgentCliUpdateAgent } from '../../shared/agent-launch/installation/agent-cli-update'
import {
  compareAppVersions,
  parseCliVersion
} from '../../shared/app-lifecycle/identity/app-version'
import { parseCodexCliVersion } from '../../shared/agent-launch/startup/codex-cli-installation'
import { quoteStartupArg } from '../../shared/agent-launch/startup/tui-agent-startup-shell'
import { agentSessionInstallCommand } from '../../shared/agent-session/lifecycle/launch/agent-session-setup-commands'
import { quotePowerShellLiteral } from '../../shared/shell/launch/powershell-native-argument'
import type { AgentCliReleaseSource } from './agent-cli-latest-release'

/** Runs `args` on the found CLI, or names a command the user runs themselves. */
export type AgentCliUpdatePlan =
  | { runnable: true; args: readonly string[] }
  | { runnable: false; command: string }

export type AgentCliUpdatePlanContext = {
  program?: string
  latest?: string | null
  platform?: NodeJS.Platform
}

type AgentCliUpdateDefinition = {
  parseVersion?: typeof parseCliVersion
  /** Its launcher runs a newer copy from elsewhere, so an unchanged file doesn't mean an unchanged version. */
  updatesOutsideLauncher?: true
  /** Whether planning an update requires comparing against the latest release version. */
  planNeedsLatest?: true
  latest: (installed: string) => AgentCliReleaseSource
  plan: (
    installed: string,
    realPath: string,
    context?: AgentCliUpdatePlanContext
  ) => AgentCliUpdatePlan
}

const npm = (pkg: string): AgentCliReleaseSource => ({ kind: 'npm', package: pkg })
const selfUpdate = (...args: string[]): (() => AgentCliUpdatePlan) => {
  const plan: AgentCliUpdatePlan = { runnable: true, args }
  return () => plan
}

// `codex update` arrived in 0.126.0; older builds are updated by hand.
const CODEX_UPDATE_COMMAND_SINCE = '0.126.0'
// Earlier releases read `qwen update` as a prompt and run it.
const QWEN_UPDATE_COMMAND_SINCE = '0.20.0'
// Below 2.0.0 is the archived Python CLI, which Kimi Code replaces rather than updates.
const KIMI_CODE_SINCE = '2.0.0'

/** The keg a Homebrew-installed CLI lives in, whose own version is the newest `brew upgrade` installs. */
export function homebrewReleaseSource(
  realPath: string
): Extract<AgentCliReleaseSource, { kind: 'homebrew' }> | null {
  const owner = /\/(Caskroom|Cellar)\/([^/]+)\//.exec(realPath.replaceAll('\\', '/'))
  return owner ? { kind: 'homebrew', keg: owner[2], cask: owner[1] === 'Caskroom' } : null
}

// Only the agent's own keg counts: a mise or Volta shim on PATH resolves into that manager's keg.
function homebrewUpgradeCommand(keg: string, realPath: string): string | null {
  const owner = homebrewReleaseSource(realPath)
  return owner?.keg === keg ? `brew upgrade ${owner.cask ? '--cask ' : ''}${keg}` : null
}

/** A POSIX global npm install and the npm from its Node prefix. */
export async function npmGlobalInstall(
  realPath: string
): Promise<{ pkg: string; dir: string; npm: string } | null> {
  const match = /^(\/.+?)\/lib\/node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(realPath)
  if (!match) {
    return null
  }
  const [, prefix, pkg] = match
  const npm = `${prefix}/bin/npm`
  try {
    await access(npm)
    return { pkg, dir: `${prefix}/lib/node_modules/${pkg}`, npm }
  } catch {
    return null
  }
}

// The CLI's own update only prints the package manager's command for an install it owns.
const packageManagerPlan = (command: string | null): AgentCliUpdatePlan | null =>
  command ? { runnable: false, command } : null

// Homebrew-managed casks cannot replace their own binary via `claude update`, so report the brew command.
function claudeUpdatePlan(_installed: string, realPath: string): AgentCliUpdatePlan {
  const command = /Microsoft[/\\]WinGet[/\\]Packages[/\\]Anthropic\.ClaudeCode_/i.test(realPath)
    ? 'winget upgrade Anthropic.ClaudeCode'
    : (homebrewUpgradeCommand('claude-code@latest', realPath) ??
      homebrewUpgradeCommand('claude-code', realPath))
  return packageManagerPlan(command) ?? { runnable: true, args: ['update'] }
}

function manualCodexUpdateCommand(realPath: string): string {
  const path = realPath.replaceAll('\\', '/')
  if (path.includes('/node_modules/@openai/codex/')) {
    return 'npm install -g @openai/codex@latest'
  }
  return (
    homebrewUpgradeCommand('codex', path) ??
    agentSessionInstallCommand('codex', process.platform) ??
    'codex update'
  )
}

// A Windows npm install resolves to its .cmd shim, not into node_modules, so it isn't recognized.
export function isNpmInstall(realPath: string): boolean {
  return realPath.includes('/node_modules/')
}

const OMP_POSIX_BINARY_INSTALL_COMMAND = 'curl -fsSL https://omp.sh/install | sh -s -- --binary'
const OMP_WINDOWS_BINARY_INSTALL_SCRIPT =
  '& ([scriptblock]::Create((irm https://omp.sh/install.ps1))) -Binary'
const SAFE_UNQUOTED_POSIX_PATH = /^[A-Za-z0-9_./:@+-]+$/
const MANAGED_GLOBAL_JS_DIR_PATTERNS = [
  /(?:^|\/)\.bun\/install\/global\/node_modules\//i,
  /(?:^|\/)lib\/node_modules\//i,
  /(?:^|\/)AppData\/Roaming\/npm\/node_modules\//i,
  /(?:^|\/)pnpm\/global\/.*\/node_modules\//i,
  /(?:^|\/)yarn\/global\/node_modules\//i
]

function parseMajorVersion(version: string | null | undefined): number | null {
  if (!version) {
    return null
  }
  const match = /^v?(\d+)\.\d+\.\d+(?:[-+].*)?$/i.exec(version.trim())
  return match ? Number(match[1]) : null
}

function isMajorUpgrade(installed: string, latest: string | null | undefined): boolean {
  const installedMajor = parseMajorVersion(installed)
  const latestMajor = parseMajorVersion(latest)
  return installedMajor !== null && latestMajor !== null && latestMajor > installedMajor
}

function isOmpForeignJsSymlink(realPath: string): boolean {
  const normalized = realPath.replaceAll('\\', '/')
  if (!/\.[cm]?js$/i.test(normalized)) {
    return false
  }
  return !MANAGED_GLOBAL_JS_DIR_PATTERNS.some((pattern) => pattern.test(normalized))
}

/** One-line command to replace a foreign OMP symlink with the standalone binary release. */
export function ompBinaryReinstallCommand(
  program?: string,
  platform: NodeJS.Platform = process.platform
): string {
  const trimmed = program?.trim()
  if (platform === 'win32') {
    if (!trimmed) {
      return `powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "${OMP_WINDOWS_BINARY_INSTALL_SCRIPT}"`
    }
    const target = quotePowerShellLiteral(trimmed).replaceAll('"', '\\"')
    return `powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "Remove-Item -Force -LiteralPath ${target}; ${OMP_WINDOWS_BINARY_INSTALL_SCRIPT}"`
  }
  if (!trimmed) {
    return OMP_POSIX_BINARY_INSTALL_COMMAND
  }
  const target =
    SAFE_UNQUOTED_POSIX_PATH.test(trimmed) && !trimmed.startsWith('-')
      ? trimmed
      : quoteStartupArg(trimmed, 'posix')
  return `rm -f ${target} && ${OMP_POSIX_BINARY_INSTALL_COMMAND}`
}

/** Matches `omp update` failures caused by refusing to overwrite a foreign symlink or shebang script. */
export function isOmpForeignSymlinkRefusal(output: string): boolean {
  if (!output) {
    return false
  }
  return (
    /foreign\s+symlink/i.test(output) ||
    (/\bshebang\b/i.test(output) &&
      /\b(?:refus(?:e|ed|ing)|cannot|can't|overwrite|symlink|script|binary)\b/i.test(output)) ||
    (/\b(?:refus(?:e|ed|ing)\s+to|cannot|can't)\s+overwrite\b/i.test(output) &&
      /\b(?:symlink|shebang|script|\.js)\b/i.test(output))
  )
}

// Major OMP upgrades cannot overwrite a foreign symlink pointing to a .js script outside managed globals.
function ompUpdatePlan(
  installed: string,
  realPath: string,
  context?: AgentCliUpdatePlanContext
): AgentCliUpdatePlan {
  if (isOmpForeignJsSymlink(realPath) && isMajorUpgrade(installed, context?.latest)) {
    return {
      runnable: false,
      command: ompBinaryReinstallCommand(context?.program, context?.platform)
    }
  }
  return { runnable: true, args: ['update'] }
}

// Other self-updates follow how the CLI was installed (native, npm, bun, Homebrew), and a
// package manager behind the release is caught by the version read after it.
const AGENT_CLI_UPDATE_DEFINITIONS: Record<AgentCliUpdateAgent, AgentCliUpdateDefinition> = {
  claude: { latest: () => ({ kind: 'claude' }), plan: claudeUpdatePlan },
  codex: {
    parseVersion: parseCodexCliVersion,
    // Codex's npm, Homebrew and standalone builds all publish from this release.
    latest: () => ({ kind: 'github', repo: 'openai/codex', tagPrefix: 'rust-v' }),
    plan: (installed, realPath) =>
      compareAppVersions(installed, CODEX_UPDATE_COMMAND_SINCE) >= 0
        ? { runnable: true, args: ['update'] }
        : { runnable: false, command: manualCodexUpdateCommand(realPath) }
  },
  // `grok update` follows the stable channel, which npm's latest tag carries.
  grok: { latest: () => npm('@xai-official/grok'), plan: selfUpdate('update') },
  // `opencode upgrade` stays on the installed major: 1.x ships as opencode-ai, 2.x as @opencode/cli.
  opencode: {
    latest: (installed) =>
      npm(compareAppVersions(installed, '2.0.0') >= 0 ? '@opencode/cli' : 'opencode-ai'),
    plan: selfUpdate('upgrade')
  },
  opencode2: { latest: () => npm('@opencode/cli'), plan: selfUpdate('upgrade') },
  omp: {
    planNeedsLatest: true,
    latest: () => npm('@oh-my-pi/pi-coding-agent'),
    plan: ompUpdatePlan
  },
  // An npm install's loader runs the newest copy in Copilot's package cache.
  copilot: {
    updatesOutsideLauncher: true,
    latest: () => npm('@github/copilot'),
    plan: selfUpdate('update')
  },
  kimi: {
    latest: () => npm('@moonshot-ai/kimi-code'),
    plan: (installed, realPath) =>
      packageManagerPlan(homebrewUpgradeCommand('kimi-code', realPath)) ??
      (compareAppVersions(installed, KIMI_CODE_SINCE) >= 0
        ? { runnable: true, args: ['update', '--yes'] }
        : {
            runnable: false,
            command:
              agentSessionInstallCommand('kimi', process.platform) ??
              'https://moonshotai.github.io/kimi-code/'
          })
  },
  cursor: {
    // The build hash would read as a prerelease of the date it was built on.
    parseVersion: (output) => parseCliVersion(output)?.split('-')[0] ?? null,
    latest: () => ({ kind: 'acp-registry', id: 'cursor' }),
    plan: selfUpdate('update')
  },
  // `hermes update` restarts the profile's gateways, which serve its open chats, so the user runs it.
  // It updates the checkout the launcher execs and leaves the launcher itself untouched.
  hermes: {
    updatesOutsideLauncher: true,
    latest: () => ({ kind: 'github', repo: 'NousResearch/hermes-agent', tagPrefix: 'v' }),
    plan: () => ({ runnable: false, command: 'hermes update' })
  },
  // `goose update` replaces its own binary with the stable release's.
  goose: {
    latest: () => ({ kind: 'github', repo: 'aaif-goose/goose', tagPrefix: 'v' }),
    plan: selfUpdate('update')
  },
  // `auggie upgrade` installs its prerelease channel, so the user installs npm's stable release.
  aug: {
    latest: () => npm('@augmentcode/auggie'),
    plan: () => ({ runnable: false, command: 'npm install -g @augmentcode/auggie@latest' })
  },
  // Both upgrade the way they were installed, as OpenCode 1.x does.
  kilo: { latest: () => npm('@kilocode/cli'), plan: selfUpdate('upgrade') },
  'mimo-code': { latest: () => npm('@mimo-ai/cli'), plan: selfUpdate('upgrade') },
  // On an npm build `qwen update` prints the command to run, which the failed update shows.
  // The standalone launcher runs the newest copy in its own folder.
  'qwen-code': {
    updatesOutsideLauncher: true,
    latest: () => npm('@qwen-code/qwen-code'),
    plan: (installed, realPath) =>
      packageManagerPlan(homebrewUpgradeCommand('qwen-code', realPath)) ??
      (compareAppVersions(installed, QWEN_UPDATE_COMMAND_SINCE) >= 0
        ? { runnable: true, args: ['update'] }
        : {
            runnable: false,
            command:
              agentSessionInstallCommand('qwen-code', process.platform) ??
              'npm install -g @qwen-code/qwen-code@latest'
          })
  },
  // `devin update` needs a terminal: without one it exits 130 before checking.
  devin: {
    latest: () => ({ kind: 'acp-registry', id: 'devin' }),
    plan: () => ({ runnable: false, command: 'devin update' })
  },
  // `codebuddy update` follows how it was installed (npm, Homebrew or its native installer).
  codebuddy: { latest: () => npm('@tencent-ai/codebuddy-code'), plan: selfUpdate('update') },
  // `agy update` installs the build Google's manifest names, as its own background updater does.
  antigravity: { latest: () => ({ kind: 'agy' }), plan: selfUpdate('update') },
  // Official `dsh` ships via npm or bundled inside the DeepSeek Harness Desktop app.
  dsh: {
    latest: () => npm('@deepseek-ai/dsh'),
    plan: (_installed, realPath) => {
      const normalized = realPath.replaceAll('\\', '/')
      const brew = homebrewUpgradeCommand('deepseek-harness', normalized)
      if (brew) {
        return { runnable: false, command: brew }
      }
      if (/\/DeepSeek Harness(?:\.app\/Contents)?\/Resources\/runtime\/cli\//i.test(normalized)) {
        return { runnable: false, command: 'https://deepseek-harness.github.io/deepseek-harness/' }
      }
      return { runnable: false, command: 'npm install -g @deepseek-ai/dsh@latest' }
    }
  }
}

export function agentCliUpdateDefinition(agent: AgentCliUpdateAgent): AgentCliUpdateDefinition {
  return AGENT_CLI_UPDATE_DEFINITIONS[agent]
}
