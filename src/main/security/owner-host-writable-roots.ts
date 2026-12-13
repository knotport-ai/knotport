import { constants } from 'node:fs'
import { access, open, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, delimiter, dirname, isAbsolute, join, parse, resolve } from 'node:path'
import { isPathInsideOrEqual } from '../../shared/file-access/cross-platform-path'
import { isBotGroupMemberSession } from '../../shared/bots/bot-group'
import {
  dedupeResolvedPaths,
  isImmutablePolicyPath,
  isSensitiveSecretPath
} from './universal-agent-sandbox-roots'
import {
  AGENT_RUNTIME_DIR_ENV_KEYS,
  type AgentSandboxLaunchOptions
} from './universal-agent-sandbox-policy'

type OwnerHostWrites = {
  roots: string[]
  extraDeniedPaths: string[]
  immutablePaths: string[]
  env: Record<string, string>
}

export type PreparedSandboxHostWrites = {
  blockedRuntimeRoots: string[]
  owner: OwnerHostWrites | null
}

export function isHostConfigRuntimeRoot(
  path: string,
  home: string,
  plan?: PreparedSandboxHostWrites
): boolean {
  return (
    plan?.blockedRuntimeRoots.includes(path) === true ||
    isPathInsideOrEqual(path, join(home, '.config'))
  )
}

const toolchainHomes = [
  ['BUN_INSTALL', '.bun'],
  ['CARGO_HOME', '.cargo'],
  ['RUSTUP_HOME', '.rustup'],
  ['PYENV_ROOT', '.pyenv'],
  ['VOLTA_HOME', '.volta'],
  ['FNM_DIR', '.fnm'],
  ['NVM_DIR', '.nvm'],
  ['MISE_DATA_DIR', '.local/share/mise'],
  ['ASDF_DATA_DIR', '.asdf']
] as const

const dotfiles = [
  '.zshenv',
  '.zprofile',
  '.zshrc',
  '.zlogin',
  '.profile',
  '.bash_profile',
  '.bashrc',
  '.bash_login',
  '.gitconfig'
]

async function existingPath(path: string, file: boolean): Promise<string | undefined> {
  try {
    const real = await realpath(path)
    const info = await stat(real)
    return (file ? info.isFile() : info.isDirectory()) ? real : undefined
  } catch {
    return undefined
  }
}

async function programPrefix(program: string, searchPath: string): Promise<string | undefined> {
  for (const entry of searchPath.split(delimiter)) {
    if (!isAbsolute(entry) || basename(entry) !== 'bin') {
      continue
    }
    const bin = resolve(entry)
    const executable = join(bin, program)
    try {
      await access(executable, constants.X_OK)
      if ((await stat(executable)).isFile()) {
        return dirname(bin)
      }
    } catch {
      continue
    }
  }
  return undefined
}

async function npmUserPrefix(config: string, home: string): Promise<string | undefined> {
  try {
    const file = await open(config, constants.O_RDONLY | constants.O_NONBLOCK)
    try {
      const info = await file.stat()
      if (!info.isFile() || info.size > 64 * 1024) {
        return undefined
      }
      const buffer = Buffer.alloc(info.size)
      const { bytesRead } = await file.read(buffer)
      const contents = buffer.toString('utf8', 0, bytesRead)
      const prefix = [
        ...contents.matchAll(/^[ \t]*prefix[ \t]*=[ \t]*(?:"([^"]+)"|'([^']+)'|([^#;\r\n]+))/gmu)
      ].at(-1)
      const value = (prefix?.[1] ?? prefix?.[2] ?? prefix?.[3])?.trim()
      return value?.replace(/^(?:~|\$\{HOME\})(?=\/)/u, () => home)
    } finally {
      await file.close()
    }
  } catch {
    return undefined
  }
}

function absolute(value: string | undefined): string | undefined {
  const candidate = value?.trim()
  return candidate && isAbsolute(candidate) ? candidate : undefined
}

export function allowsOwnerHostWrites(session: AgentSandboxLaunchOptions): boolean {
  return (
    (session.profile ?? 'workspace-yolo') === 'workspace-yolo' &&
    session.actsFor === 'owner' &&
    !session.tainted &&
    !session.blockOwnerHostWrites &&
    !isBotGroupMemberSession(session.sessionId)
  )
}

export async function prepareSandboxHostWrites(
  session: AgentSandboxLaunchOptions,
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform = process.platform
): Promise<PreparedSandboxHostWrites | undefined> {
  if (platform !== 'darwin' && platform !== 'linux') {
    return undefined
  }
  const home = resolve(session.homeDir ?? env.HOME ?? homedir())
  const runtimeRoots = dedupeResolvedPaths(
    AGENT_RUNTIME_DIR_ENV_KEYS.map((key) => absolute(env[key]))
  )
  const [hostConfig, owner] = await Promise.all([
    runtimeRoots.length ? realpath(join(home, '.config')).catch(() => null) : null,
    allowsOwnerHostWrites(session) ? resolveOwnerHostWrites(home, env, platform, session) : null
  ])
  const blockedRuntimeRoots = hostConfig
    ? (
        await Promise.all(
          runtimeRoots.map(async (path) => {
            const real = await realpath(path).catch(() => path)
            return isPathInsideOrEqual(real, hostConfig) ? path : undefined
          })
        )
      ).filter((path): path is string => path !== undefined)
    : []
  return { owner, blockedRuntimeRoots }
}

async function resolveOwnerHostWrites(
  homeDir: string,
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform,
  session: AgentSandboxLaunchOptions
): Promise<OwnerHostWrites | null> {
  const home = await existingPath(homeDir, false)
  if (!home) {
    return null
  }
  const config = join(home, '.config')
  const xdgConfig = absolute(env.XDG_CONFIG_HOME)
  const alternateGhDirs = [absolute(env.GH_CONFIG_DIR), xdgConfig && join(xdgConfig, 'gh')].filter(
    (path): path is string => Boolean(path && resolve(path) !== join(homeDir, '.config/gh'))
  )
  const data = absolute(env.XDG_DATA_HOME) ?? join(home, '.local/share')
  const cache = absolute(env.XDG_CACHE_HOME) ?? join(home, '.cache')
  const brewConfig = absolute(env.XDG_CONFIG_HOME ?? env.HOMEBREW_XDG_CONFIG_HOME)
  const pnpm =
    platform === 'darwin' && !absolute(env.XDG_DATA_HOME)
      ? join(home, 'Library/pnpm')
      : join(data, 'pnpm')
  const searchPath = env.PATH ?? process.env.PATH ?? ''
  const brew =
    absolute(env.HOMEBREW_PREFIX) ??
    (await programPrefix('brew', searchPath)) ??
    (await programPrefix(
      'brew',
      platform === 'darwin' ? '/opt/homebrew/bin:/usr/local/bin' : '/home/linuxbrew/.linuxbrew/bin'
    ))
  const envNpmPrefix = absolute(env.npm_config_prefix ?? env.NPM_CONFIG_PREFIX)
  const npmConfig = env.npm_config_userconfig ?? env.NPM_CONFIG_USERCONFIG
  const userPrefix =
    !envNpmPrefix && (!npmConfig || resolve(npmConfig) === join(homeDir, '.npmrc'))
      ? absolute(await npmUserPrefix(join(home, '.npmrc'), home))
      : undefined
  const npm =
    envNpmPrefix ?? userPrefix ?? absolute(env.PREFIX) ?? (await programPrefix('npm', searchPath))
  const deniedPaths = dedupeResolvedPaths([
    ...(session.deniedReadPaths ?? []),
    session.ownerControlSocketPath,
    ...(session.botHomes ?? []),
    ...alternateGhDirs,
    join(home, '.netrc'),
    join(home, '.npmrc'),
    join(home, '.git-credentials'),
    join(home, '.ssh'),
    join(home, '.aws'),
    join(home, '.gnupg'),
    join(home, '.kube'),
    join(home, '.knotport'),
    join(home, 'Library/Keychains'),
    join(config, 'gh')
  ])
  const protectedPaths = [
    ...deniedPaths,
    ...(await Promise.all(deniedPaths.map((path) => realpath(path).catch(() => path))))
  ]
  const isAllowed = (path: string): boolean =>
    dirname(path) !== parse(path).root &&
    !isPathInsideOrEqual(path, home) &&
    !isImmutablePolicyPath(path) &&
    !isSensitiveSecretPath(path, home) &&
    (!isPathInsideOrEqual('/usr', path) || isPathInsideOrEqual('/usr/local', path)) &&
    !['/System', '/Library', '/Applications', '/private/etc', '/etc', '/dev', '/proc', '/sys'].some(
      (root) => isPathInsideOrEqual(root, path)
    ) &&
    !protectedPaths.some((denied) => denied && isPathInsideOrEqual(denied, path))

  const dirs = [
    brew,
    npm,
    env.HOMEBREW_CELLAR,
    env.HOMEBREW_REPOSITORY,
    brew && (brewConfig ? join(brewConfig, 'homebrew') : join(home, '.homebrew')),
    env.PNPM_HOME,
    env.npm_config_store_dir ?? env.NPM_CONFIG_STORE_DIR,
    env.npm_config_global_dir ?? env.NPM_CONFIG_GLOBAL_DIR,
    pnpm,
    join(home, '.pnpm-store'),
    ...toolchainHomes.map(
      ([variable, fallback]) => absolute(env[variable]) ?? join(home, fallback)
    ),
    env.ASDF_DIR,
    env.MISE_CACHE_DIR,
    join(data, 'fnm'),
    ...['bin', 'share', 'state'].map((dir) => join(home, '.local', dir)),
    absolute(env.UV_CACHE_DIR) ?? join(cache, 'uv'),
    absolute(env.UV_TOOL_DIR) ?? join(data, 'uv/tools'),
    absolute(env.UV_PYTHON_INSTALL_DIR) ?? join(data, 'uv/python'),
    env.UV_TOOL_BIN_DIR,
    env.UV_PYTHON_BIN_DIR,
    absolute(env.PIPX_HOME) ?? join(data, 'pipx'),
    env.PIPX_BIN_DIR,
    env.PIPX_MAN_DIR,
    ...(env.GOPATH?.split(delimiter) ?? [join(home, 'go')]),
    env.GOBIN,
    config,
    platform === 'darwin' ? join(home, 'Library/Preferences') : undefined
  ]
  const admissiblePath = async (path: string | undefined, file: boolean) => {
    const candidate = absolute(path)
    const real = candidate && (await existingPath(candidate, file))
    return real && isAllowed(real) ? real : undefined
  }
  const rootPaths = async (candidate: string | undefined, file: boolean) => {
    const path = await admissiblePath(candidate, file)
    if (!path) {
      return []
    }
    const alias = platform === 'linux' ? absolute(candidate) : undefined
    return alias ? [path, resolve(alias)] : [path]
  }
  const roots = [
    ...new Set(
      (
        await Promise.all([
          ...dirs.map((dir) => rootPaths(dir, false)),
          ...dotfiles.map((name) => rootPaths(join(home, name), true))
        ])
      ).flat()
    )
  ]
  if (!roots.length) {
    return null
  }
  // Forward the resolved prefix while npm's credential-bearing config stays sealed.
  const prefix = await admissiblePath(userPrefix, false)
  const envPatch: Record<string, string> = prefix ? { npm_config_prefix: prefix } : {}
  return {
    roots,
    extraDeniedPaths: dedupeResolvedPaths(alternateGhDirs),
    immutablePaths: [
      join(home, '.knotport'),
      ...(platform === 'darwin' ? [join(home, 'Library/Keychains')] : [])
    ],
    env: envPatch
  }
}
