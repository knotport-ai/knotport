import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import React from 'react'
import { FileText, GitPullRequest, Lock } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { RepoMark } from '@/components/repo/RepoMark'
import { getProjectProviderIdentity } from '../../../../../shared/project/host-setup/project-host-setup-projection'
import { normalizeGitHubRemoteHost } from '../../../../../shared/git/remotes/git-remote-host-alias'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type {
  GitHubIssueType,
  GitHubProjectRow
} from '../../../../../shared/github/projects/project-types'
import { ProjectIssueTypeCell } from './ProjectCellIssueType'

function findMatchingProjectRepo(
  repos: readonly Repo[],
  repository: string | null,
  sourceHost?: string
): Repo | null {
  if (!repository) {
    return null
  }
  const normalizedSlug = repository.trim().toLowerCase()
  const normalizedHost = sourceHost ? normalizeGitHubRemoteHost(sourceHost) : null
  for (const repo of repos) {
    const identity = getProjectProviderIdentity(repo)
    if (!identity || identity.provider !== 'github') {
      continue
    }
    if (`${identity.owner}/${identity.repo}`.toLowerCase() !== normalizedSlug) {
      continue
    }
    if (normalizedHost) {
      const repoHost = normalizeGitHubRemoteHost(identity.host ?? 'github.com')
      if (repoHost !== normalizedHost) {
        continue
      }
    }
    return repo
  }
  return null
}

export function ProjectTitleCell({
  row,
  onOpenDialog,
  sourceHost
}: {
  row: GitHubProjectRow
  onOpenDialog?: () => void
  sourceHost?: string
}): React.JSX.Element {
  const t = useTranslate()
  const repos = useAppStore((state) => state.repos)
  const rowRepo = findMatchingProjectRepo(repos, row.content.repository, sourceHost)
  if (row.itemType === 'REDACTED') {
    return (
      <div className="flex items-center gap-2 text-muted-foreground">
        <Lock className="size-3.5" />
        <span className="italic">
          {t('auto.components.github.project.ProjectCell.af5d8c912a', 'Restricted item')}
        </span>
      </div>
    )
  }
  const content = (
    <div className="flex min-w-0 items-center gap-2">
      {rowRepo ? (
        <span
          data-row-repo-mark={rowRepo.id}
          title={rowRepo.displayName}
          className="inline-flex shrink-0"
        >
          <RepoMark repo={rowRepo} size="sm" />
        </span>
      ) : null}
      {row.itemType === 'PULL_REQUEST' ? (
        <GitPullRequest className="size-3.5 shrink-0 text-muted-foreground" />
      ) : null}
      {row.content.number != null ? (
        <span className="shrink-0 font-mono text-2xs text-muted-foreground">
          #{row.content.number}
        </span>
      ) : null}
      <span className="truncate text-[13px] font-medium">{row.content.title}</span>
    </div>
  )
  if (row.itemType === 'DRAFT_ISSUE') {
    return <div className="flex items-center gap-2">{content}</div>
  }
  return (
    <button
      type="button"
      data-task-detail-trigger=""
      onClick={onOpenDialog}
      className="flex h-full w-full min-w-0 cursor-pointer items-center text-left hover:underline"
    >
      {content}
    </button>
  )
}

export function ProjectTypeCell({
  row,
  editable,
  sourceHost,
  sourceTarget,
  onEditIssueType
}: {
  row: GitHubProjectRow
  editable: boolean
  sourceHost?: string
  sourceTarget: RuntimeClientTarget
  onEditIssueType?: (issueType: GitHubIssueType | null) => void
}): React.JSX.Element {
  const t = useTranslate()
  if (row.itemType === 'ISSUE') {
    return (
      <ProjectIssueTypeCell
        row={row}
        editable={editable}
        sourceHost={sourceHost}
        sourceTarget={sourceTarget}
        onEditIssueType={onEditIssueType}
      />
    )
  }
  const meta =
    row.itemType === 'PULL_REQUEST'
      ? {
          Icon: GitPullRequest,
          label: t('auto.components.github.project.ProjectCell.d0d0e13a5a', 'PR')
        }
      : row.itemType === 'DRAFT_ISSUE'
        ? {
            Icon: FileText,
            label: t('auto.components.github.project.ProjectCell.6efdc0d920', 'Draft')
          }
        : {
            Icon: Lock,
            label: t('auto.components.github.project.ProjectCell.8d669084f6', 'Restricted')
          }
  const { Icon, label } = meta
  return (
    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
      <Icon className="size-3.5 shrink-0" />
      <span className="truncate">{label}</span>
    </span>
  )
}
