// Path-root and immutability helpers for universal agent workspace sandboxing.
import { constants } from 'node:fs'
import { access, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path'

const IMMUTABLE_POLICY_FILENAMES = new Set(['bot.json', 'SOUL.md', 'AGENTS.md'])
const IMMUTABLE_POLICY_DIRNAME = '.knotport'

const DEFAULT_SENSITIVE_HOME_REL_DIRS = [
  '.ssh',
  '.aws',
  '.gnupg',
  '.kube',
  '.config/gh',
  '.knotport/context-vault',
  '.knotport/bot-tool-credentials'
] as const

export function isImmutablePolicyPath(candidate: string): boolean {
  const normalized = resolve(candidate)
  const name = basename(normalized)
  if (IMMUTABLE_POLICY_FILENAMES.has(name) || name === IMMUTABLE_POLICY_DIRNAME) {
    return true
  }
  return normalized.split(/[\\/]/).includes(IMMUTABLE_POLICY_DIRNAME)
}

export function isSensitiveSecretPath(candidate: string, homeDir: string): boolean {
  const normalized = resolve(candidate)
  const resolvedHome = resolve(homeDir)
  for (const rel of DEFAULT_SENSITIVE_HOME_REL_DIRS) {
    const denied = resolve(join(resolvedHome, rel))
    if (normalized === denied || normalized.startsWith(`${denied}/`)) {
      return true
    }
  }
  return false
}

export function dedupeResolvedPaths(paths: readonly (string | null | undefined)[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const entry of paths) {
    const trimmed = entry?.trim()
    if (!trimmed) {
      continue
    }
    const normalized = resolve(trimmed)
    if (!seen.has(normalized)) {
      seen.add(normalized)
      out.push(normalized)
    }
  }
  return out
}

async function canonicalFile(path: string): Promise<string | null> {
  try {
    return (await stat(path)).isFile() ? await realpath(path) : null
  } catch {
    return null
  }
}

async function resolveProgram(command: string, searchPath?: string): Promise<string | null> {
  if (isAbsolute(command)) {
    return command
  }
  if (!command || command.includes('/')) {
    return null
  }
  for (const dir of searchPath?.split(delimiter) ?? []) {
    if (!isAbsolute(dir)) {
      continue
    }
    const path = join(dir, command)
    try {
      await access(path, constants.X_OK)
      if ((await stat(path)).isFile()) {
        return path
      }
    } catch {
      // Missing or inaccessible PATH entry.
    }
  }
  return null
}

async function executableReadableRoots(
  command: string,
  homeDir: string,
  searchPath?: string
): Promise<string[]> {
  const program = await resolveProgram(command, searchPath)
  const target = program ? await canonicalFile(program) : null
  if (!program || !target || isSensitiveSecretPath(target, homeDir)) {
    return []
  }
  const pkg = target.match(/^(.+\/node_modules\/(?:@[^/]+\/)?[^/]+)\//u)?.[1]
  return pkg ? [program, target, pkg] : [program, target]
}

export function nodeScriptEntrypoint(
  command: string,
  args: readonly string[],
  cwd?: string
): string | undefined {
  const script = args[0]
  if (
    !script ||
    script.startsWith('-') ||
    !/^node(?:\.exe)?$/iu.test(basename(command)) ||
    !/\.(?:[cm]?[jt]s|[jt]sx)$/iu.test(script)
  ) {
    return undefined
  }
  return isAbsolute(script) ? script : cwd && isAbsolute(cwd) ? resolve(cwd, script) : undefined
}

export function runtimeLaunchPrograms(
  input: {
    command: string
    args: readonly string[]
    cwd?: string
    agentCommand?: string
    stdioCommands?: readonly string[]
  },
  env: Readonly<Record<string, string | undefined>>,
  guard: string,
  extraCommands: readonly string[] = []
) {
  const commands = [
    input.command,
    input.agentCommand,
    'node',
    'pnpm',
    'uv',
    ...extraCommands,
    ...(input.stdioCommands ?? [])
  ]
  const nodeScript = nodeScriptEntrypoint(input.command, input.args, input.cwd)
  return {
    commands: [
      ...new Set(
        commands
          .filter((cmd): cmd is string => Boolean(cmd))
          .map((cmd) =>
            input.cwd && !isAbsolute(cmd) && cmd.includes('/') ? resolve(input.cwd, cmd) : cmd
          )
      )
    ],
    bundle_commands: [env.KNOTPORT_CLI_COMMAND, process.execPath, guard].filter(
      (cmd): cmd is string => Boolean(cmd)
    ),
    search_path: (env.PATH ?? process.env.PATH ?? '').split(delimiter).filter(isAbsolute),
    ...(nodeScript ? { node_script: nodeScript } : {})
  }
}

function bundleOfExecutable(file: string): string | undefined {
  return file.match(/^(.+?\.app)\/Contents\/(?:MacOS\/[^/]+|Resources\/bin\/knotport)$/u)?.[1]
}

export async function preparedLaunchRoots(
  env: Readonly<Record<string, string | undefined>>,
  programs: readonly (string | undefined)[],
  homeDir = env.HOME || homedir()
): Promise<string[]> {
  const launchers = [env.KNOTPORT_CLI_COMMAND, env.KNOTPORT_GUARD_BIN, process.execPath].filter(
    (value): value is string => Boolean(value && isAbsolute(value))
  )
  const commands = [...new Set(programs.filter((command): command is string => Boolean(command)))]
  const searchPath = env.PATH ?? process.env.PATH
  const [tools, targets] = await Promise.all([
    Promise.all(commands.map((command) => executableReadableRoots(command, homeDir, searchPath))),
    Promise.all(launchers.map(canonicalFile))
  ])
  return dedupeResolvedPaths([
    ...tools.flat(),
    ...launchers,
    ...targets.flatMap((file) => (file ? [file, bundleOfExecutable(file)] : []))
  ]).filter((path) => !isSensitiveSecretPath(path, homeDir))
}

/** Default writable/readable runtime dir for agents that store state outside env-configured homes. */
export function defaultAgentRuntimeDirs(
  command: string,
  homeDir: string,
  env: Readonly<Record<string, string>> = {}
): string[] {
  const cmdBase = basename(command).toLowerCase()
  if (cmdBase === 'codex' && !env.CODEX_HOME) {
    return [join(homeDir, '.codex')]
  }
  if (cmdBase === 'claude' && !env.CLAUDE_CONFIG_DIR) {
    return [join(homeDir, '.claude')]
  }
  if (cmdBase === 'agy' || cmdBase === 'antigravity' || cmdBase === 'gemini') {
    return [
      join(
        cmdBase === 'gemini' && env.GEMINI_CLI_HOME && isAbsolute(env.GEMINI_CLI_HOME)
          ? env.GEMINI_CLI_HOME
          : homeDir,
        '.gemini'
      )
    ]
  }
  if (cmdBase === 'opencode' || cmdBase === 'opencode2' || cmdBase === 'devin') {
    const app = cmdBase === 'devin' ? 'devin' : 'opencode'
    const dirs = (
      [
        ['XDG_DATA_HOME', '.local/share'],
        ['XDG_STATE_HOME', '.local/state'],
        ['XDG_CONFIG_HOME', '.config'],
        ['XDG_CACHE_HOME', '.cache']
      ] as const
    )
      .filter(([key]) => !env[key]?.trim())
      .map(([, rel]) => join(homeDir, rel, app))
    const dbPath = app === 'opencode' ? env.OPENCODE_DB?.trim() : undefined
    const dbDir = dbPath && isAbsolute(dbPath) ? resolve(dirname(dbPath)) : null
    if (dbDir && dbDir !== resolve(homeDir) && dbDir !== '/') {
      dirs.push(dbDir)
    }
    return dirs
  }
  if (cmdBase === 'omp') {
    return [join(homeDir, '.omp')]
  }
  return []
}

/** Read-only runtime resources some agents load from outside their state dirs. */
export function defaultAgentReadableRuntimeDirs(command: string, homeDir: string): string[] {
  const cmdBase = basename(command).toLowerCase()
  if (cmdBase === 'omp') {
    return [join(homeDir, '.o2', 'lib')]
  }
  if (cmdBase === 'opencode' || cmdBase === 'opencode2') {
    return [join(homeDir, '.opencode')]
  }
  return []
}

/** Extra readable roots for Knotport's own CLI shim/runtime and bundled app runtime. */
export function cliAndAgentReadableRoots(
  baseEnv: Readonly<Record<string, string>>,
  guardBinaryPath: string
): string[] {
  const roots: string[] = []
  const cliCmd = baseEnv.KNOTPORT_CLI_COMMAND?.trim()
  if (cliCmd && isAbsolute(cliCmd)) {
    const cliBinDir = dirname(cliCmd)
    // Allow `<userData>/cli` only (never `<userData>` itself, which holds `knotport-runtime.json`).
    if (basename(cliBinDir) === 'bin' && basename(dirname(cliBinDir)) === 'cli') {
      roots.push(dirname(cliBinDir))
    }
    roots.push(cliCmd)
    const guardNorm = resolve(guardBinaryPath)
    const cratesMarker = '/crates/knotport-guard/'
    const cratesIdx = guardNorm.indexOf(cratesMarker)
    if (cratesIdx > 0) {
      const repoRoot = guardNorm.slice(0, cratesIdx)
      roots.push(
        join(repoRoot, 'out'),
        join(repoRoot, 'node_modules'),
        join(repoRoot, 'src', 'packages')
      )
    }
  }
  return roots
}

export function buildImmutablePolicyPaths(
  roots: readonly (string | null | undefined)[],
  explicit?: readonly string[]
): string[] {
  const out: string[] = []
  for (const root of dedupeResolvedPaths(roots)) {
    for (const filename of IMMUTABLE_POLICY_FILENAMES) {
      out.push(join(root, filename))
    }
    out.push(join(root, IMMUTABLE_POLICY_DIRNAME))
  }
  for (const pathEntry of explicit ?? []) {
    if (pathEntry.trim()) {
      out.push(resolve(pathEntry.trim()))
    }
  }
  return dedupeResolvedPaths(out)
}
