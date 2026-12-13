import type { ExecutionHostId } from '../../shared/execution-host/execution-host'
import type { GitHubRepositoryIdentity } from '../../shared/github/repositories/repository-identity'
import type { RepoKind } from '../../shared/repository/repo-types'
import {
  githubAvatarIcon,
  githubAvatarSlug,
  type RepoIcon
} from '../../shared/repository/appearance/repo-icon'
import { getRepoSlug } from '../github/client/fetch/repo-slug-upstream'
import {
  resolveFilesystemRouteForHost,
  resolveGitRouteForHost
} from '../providers/execution-host-provider-dispatch'
import { detectGitRemoteIdentity } from '../workspaces/catalog/repo-git-remote-identity'
import { detectRepoFileIcon } from './repo-icon-file-detection'

// Runtime hosts must be refused: a null connection would read this machine's paths.
function repoRemoteReadConnection(
  executionHostId: ExecutionHostId
): { kind: 'refuse' } | { kind: 'dial'; connectionId: string | null } {
  const route = resolveGitRouteForHost(executionHostId)
  switch (route.kind) {
    case 'local':
      return { kind: 'dial', connectionId: null }
    case 'ssh':
      return { kind: 'dial', connectionId: route.connectionId }
    case 'runtime':
      return { kind: 'refuse' }
  }
}

export async function detectGitHubAvatarIcon(
  repoPath: string,
  executionHostId: ExecutionHostId,
  upstream?: GitHubRepositoryIdentity | null
): Promise<RepoIcon | null> {
  try {
    const target = repoRemoteReadConnection(executionHostId)
    if (target.kind === 'refuse') {
      return null
    }
    const slug = githubAvatarSlug(await getRepoSlug(repoPath, target.connectionId), upstream)
    return slug ? githubAvatarIcon(slug) : null
  } catch {
    return null
  }
}

async function detectRepoLocalIcon(
  repoPath: string,
  executionHostId: ExecutionHostId
): Promise<RepoIcon | undefined> {
  try {
    const route = resolveFilesystemRouteForHost(executionHostId)
    return (await detectRepoFileIcon(repoPath, route)) ?? undefined
  } catch {
    return undefined
  }
}

export async function detectRepoIcon({
  repoPath,
  kind,
  executionHostId,
  upstream
}: {
  repoPath: string
  kind: RepoKind
  executionHostId: ExecutionHostId
  upstream?: GitHubRepositoryIdentity | null
}): Promise<RepoIcon | undefined> {
  return (
    (await detectRepoLocalIcon(repoPath, executionHostId)) ??
    (kind === 'git'
      ? ((await detectGitHubAvatarIcon(repoPath, executionHostId, upstream)) ?? undefined)
      : undefined)
  )
}

export async function detectRepoLocalMetadata({
  repoPath,
  kind,
  executionHostId
}: {
  repoPath: string
  kind: RepoKind
  executionHostId: ExecutionHostId
}) {
  const gitRemoteIdentity =
    kind === 'git'
      ? await detectGitRemoteIdentity(repoPath, executionHostId, { hostGit: true })
      : null
  const repoIcon = await detectRepoLocalIcon(repoPath, executionHostId)
  return {
    ...(repoIcon ? { repoIcon } : {}),
    ...(gitRemoteIdentity ? { gitRemoteIdentity } : {})
  }
}
