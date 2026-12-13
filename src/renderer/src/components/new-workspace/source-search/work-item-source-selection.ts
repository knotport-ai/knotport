import type { TaskSourceContext } from '../../../../../shared/work-items/task-source-context'
import {
  buildGitHubWorkspaceSource,
  buildGitLabWorkspaceSource,
  buildLinearWorkspaceSource,
  type WorkspaceSourceLinkedItem
} from '../../../../../shared/new-workspace/workspace-source'
import { parseGitHubIssueOrPRLink } from '../../../../../shared/github/repositories/links'
import { parseGitLabIssueOrMRLink } from '../../../../../shared/new-workspace/gitlab-links'
import type { RowEntry } from '../name-field/smart-workspace-name-field-model'

export type WorkItemSourceContexts = Record<
  'github' | 'gitlab' | 'linear',
  TaskSourceContext | null
>
export function resolveWorkItemSourceRow(
  row: RowEntry,
  contexts: WorkItemSourceContexts
):
  | (WorkspaceSourceLinkedItem & { identifier?: string; taskSourceContext?: TaskSourceContext })
  | null {
  if (row.kind === 'github' || row.kind === 'gitlab') {
    const { type, number, title, url, repoId } = row.item
    const source =
      row.kind === 'github'
        ? buildGitHubWorkspaceSource({ ...row.item, type: row.item.type })
        : buildGitLabWorkspaceSource(row.item)
    const context = contexts[row.kind]
    const github = row.kind === 'github' ? parseGitHubIssueOrPRLink(url) : null
    const gitlab = row.kind === 'gitlab' ? parseGitLabIssueOrMRLink(url) : null
    const identity = github
      ? { provider: 'github' as const, ...github.slug }
      : gitlab
        ? { provider: 'gitlab' as const, webUrl: `${new URL(url).origin}/${gitlab.slug.path}` }
        : context?.providerIdentity
    return {
      provider: source.provider,
      type,
      number,
      title,
      url,
      repoId,
      taskSourceContext: context ? { ...context, providerIdentity: identity } : undefined
    }
  }
  if (row.kind === 'linear') {
    const { linearBranchName: _branchName, ...source } = buildLinearWorkspaceSource(row.issue)
    return {
      ...source,
      identifier: row.issue.identifier,
      taskSourceContext: contexts.linear
        ? {
            ...contexts.linear,
            providerIdentity: {
              provider: 'linear',
              workspaceId: row.issue.workspaceId,
              workspaceName: row.issue.workspaceName,
              teamId: row.issue.team.id,
              teamKey: row.issue.team.key
            }
          }
        : undefined
    }
  }
  return null
}
