// Pure validation and deterministic CLI argument builders for Apple Container microVMs.
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { isAbsolute, posix, resolve } from 'node:path'
import { EnvironmentProviderError } from '../environment-providers/environment-provider-driver'

export const DEFAULT_APPLE_CONTAINER_CLI = 'container'
export const DEFAULT_APPLE_CONTAINER_IMAGE = 'debian:bookworm-slim'
export const APPLE_CONTAINER_WORKSPACE_MOUNT = '/workspace'

const FORBIDDEN_HOST_SECRET_SEGMENTS = [
  '.ssh',
  '.aws',
  '.gnupg',
  '.kube',
  '.config/gh',
  '.knotport/context-vault',
  'ContextVault',
  '.netrc',
  '.npmrc',
  '.git-credentials',
  'Library/Keychains'
] as const

const FORBIDDEN_SECRET_ENV_PREFIXES = [
  'AWS_',
  'OPENAI_',
  'ANTHROPIC_',
  'GOOGLE_API_',
  'GEMINI_API_',
  'GITHUB_',
  'GH_',
  'SSH_',
  'GPG_',
  'KNOTPORT_SECRET',
  'KNOTPORT_ROOT_KEY'
] as const

const FORBIDDEN_SECRET_ENV_EXACT = new Set([
  'NPM_TOKEN',
  'KUBECONFIG',
  'DOCKER_AUTH_CONFIG',
  'PGPASSWORD'
])

export type AppleContainerNetworkMode = 'none' | 'egress-proxy'

export type AppleContainerLaunchSpec = {
  workspaceId: string
  worktreePath: string
  image?: string
  readOnlyWorktree?: boolean
  readOnlyRootFs?: boolean
  networkMode?: AppleContainerNetworkMode
  egressProxyUrl?: string
  cpus?: number
  memoryMb?: number
  command?: readonly string[]
  env?: Readonly<Record<string, string>>
  homeDir?: string
}

export type AppleContainerLaunchCommand = {
  program: string
  args: string[]
  containerName: string
  resolvedWorktreePath: string
  networkMode: AppleContainerNetworkMode
  readOnlyWorktree: boolean
  readOnlyRootFs: boolean
}

/** Produces a deterministic, DNS-safe container name for a Knotport workspace. */
export function buildAppleContainerName(workspaceId: string): string {
  const trimmed = workspaceId.trim()
  if (!trimmed) {
    throw new EnvironmentProviderError(
      'invalid_request',
      'workspaceId must be non-empty for Apple Container microVM creation.'
    )
  }
  const slug = trimmed
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28)
  const digest = createHash('sha256').update(trimmed).digest('hex').slice(0, 10)
  return `knotport-vm-${slug || 'ws'}-${digest}`
}

function normalizePosixPath(input: string): string {
  return posix.normalize(input.replace(/\\/g, '/'))
}

function isSameOrChildPath(candidate: string, ancestor: string): boolean {
  const normCandidate = normalizePosixPath(candidate).replace(/\/+$/, '') || '/'
  const normAncestor = normalizePosixPath(ancestor).replace(/\/+$/, '') || '/'
  return normCandidate === normAncestor || normCandidate.startsWith(`${normAncestor}/`)
}

/** Validates that a mounted worktree path is absolute, safe for CLI args, and never exposes host secrets. */
export function validateAppleContainerWorktreePath(
  worktreePath: string,
  homeDir: string = homedir()
): string {
  const trimmed = worktreePath.trim()
  if (!trimmed || !isAbsolute(trimmed)) {
    throw new EnvironmentProviderError('invalid_request', 'Worktree path must be an absolute path.')
  }
  if (/[\0\r\n:,]/.test(trimmed)) {
    throw new EnvironmentProviderError(
      'invalid_request',
      'Worktree path contains forbidden control or mount delimiter characters.'
    )
  }

  const resolved = normalizePosixPath(resolve(trimmed))
  if (resolved === '/' || resolved === '/Users' || resolved === '/home') {
    throw new EnvironmentProviderError(
      'invalid_request',
      `Refusing to mount broad host root path "${resolved}" into an ephemeral microVM.`
    )
  }

  const normalizedHome = homeDir ? normalizePosixPath(resolve(homeDir)) : null
  if (normalizedHome && resolved === normalizedHome) {
    throw new EnvironmentProviderError(
      'invalid_request',
      'Refusing to mount the user home directory into an ephemeral microVM.'
    )
  }

  for (const segment of FORBIDDEN_HOST_SECRET_SEGMENTS) {
    const lowerResolved = resolved.toLowerCase()
    const lowerSegment = `/${segment.toLowerCase()}`
    const matchesHomeSecret =
      normalizedHome !== null &&
      isSameOrChildPath(resolved, normalizePosixPath(posix.join(normalizedHome, segment)))
    const matchesSegment =
      lowerResolved.endsWith(lowerSegment) || lowerResolved.includes(`${lowerSegment}/`)
    if (matchesHomeSecret || matchesSegment) {
      throw new EnvironmentProviderError(
        'invalid_request',
        `Refusing to mount host secret path "${segment}" into an ephemeral microVM.`,
        'forbidden_secret_mount'
      )
    }
  }

  return resolved
}

export function isForbiddenHostSecretEnvKey(key: string): boolean {
  const upper = key.trim().toUpperCase()
  return (
    !upper ||
    FORBIDDEN_SECRET_ENV_EXACT.has(upper) ||
    FORBIDDEN_SECRET_ENV_PREFIXES.some((prefix) => upper.startsWith(prefix))
  )
}

/** Strips sensitive host secret variables and produces deterministic sorted env pairs. */
export function sanitizeAppleContainerEnv(
  env?: Readonly<Record<string, string>>
): [string, string][] {
  if (!env) {
    return []
  }
  const clean: [string, string][] = []
  for (const key of Object.keys(env).sort()) {
    const trimmedKey = key.trim()
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(trimmedKey) || isForbiddenHostSecretEnvKey(trimmedKey)) {
      continue
    }
    const value = env[key]
    if (typeof value === 'string' && !value.includes('\0')) {
      clean.push([trimmedKey, value])
    }
  }
  return clean
}

function validateEgressProxyUrl(rawUrl: string | undefined): string {
  const trimmed = rawUrl?.trim()
  if (!trimmed) {
    throw new EnvironmentProviderError(
      'invalid_request',
      'egressProxyUrl is required when networkMode is "egress-proxy".'
    )
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new EnvironmentProviderError('invalid_request', `Invalid egressProxyUrl "${trimmed}".`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new EnvironmentProviderError(
      'invalid_request',
      'egressProxyUrl must use http:// or https://.'
    )
  }
  return parsed.toString().replace(/\/$/, '')
}

/** Builds a safe, deterministic Apple Container microVM `run` invocation for an untrusted repo. */
export function buildAppleContainerLaunchCommand(
  spec: AppleContainerLaunchSpec,
  cliPath: string = DEFAULT_APPLE_CONTAINER_CLI
): AppleContainerLaunchCommand {
  const containerName = buildAppleContainerName(spec.workspaceId)
  const resolvedWorktreePath = validateAppleContainerWorktreePath(spec.worktreePath, spec.homeDir)
  const image = (spec.image ?? DEFAULT_APPLE_CONTAINER_IMAGE).trim()
  if (!image || /\s/.test(image) || image.startsWith('-')) {
    throw new EnvironmentProviderError('invalid_request', `Invalid container image "${image}".`)
  }
  const cpus = Math.max(1, Math.min(16, Math.trunc(spec.cpus ?? 2)))
  const memoryMb = Math.max(256, Math.min(32_768, Math.trunc(spec.memoryMb ?? 2048)))
  const readOnlyWorktree = spec.readOnlyWorktree === true
  const readOnlyRootFs = spec.readOnlyRootFs === true
  const networkMode: AppleContainerNetworkMode = spec.networkMode ?? 'none'

  const envEntries = new Map<string, string>(sanitizeAppleContainerEnv(spec.env))
  if (networkMode === 'egress-proxy') {
    const proxyUrl = validateEgressProxyUrl(spec.egressProxyUrl)
    envEntries.set('HTTP_PROXY', proxyUrl)
    envEntries.set('HTTPS_PROXY', proxyUrl)
    envEntries.set('NO_PROXY', 'localhost,127.0.0.1')
  }

  const volumeSpec = `${resolvedWorktreePath}:${APPLE_CONTAINER_WORKSPACE_MOUNT}${readOnlyWorktree ? ':ro' : ''}`
  const args: string[] = [
    'run',
    '--detach',
    '--name',
    containerName,
    '--cpus',
    String(cpus),
    '--memory',
    `${memoryMb}M`,
    '--network',
    networkMode === 'none' ? 'none' : 'default',
    ...(readOnlyRootFs ? ['--read-only'] : []),
    '--workdir',
    APPLE_CONTAINER_WORKSPACE_MOUNT,
    '--volume',
    volumeSpec
  ]

  for (const key of [...envEntries.keys()].sort()) {
    args.push('--env', `${key}=${envEntries.get(key) ?? ''}`)
  }
  args.push(
    image,
    ...(spec.command && spec.command.length > 0 ? spec.command : ['sleep', 'infinity'])
  )

  return {
    program: cliPath.trim() || DEFAULT_APPLE_CONTAINER_CLI,
    args,
    containerName,
    resolvedWorktreePath,
    networkMode,
    readOnlyWorktree,
    readOnlyRootFs
  }
}

export const buildAppleContainerStopArgs = (name: string): string[] => ['stop', name]
export const buildAppleContainerStartArgs = (name: string): string[] => ['start', name]
export const buildAppleContainerDeleteArgs = (name: string): string[] => ['delete', '--force', name]
export const buildAppleContainerInspectArgs = (name: string): string[] => ['inspect', name]
