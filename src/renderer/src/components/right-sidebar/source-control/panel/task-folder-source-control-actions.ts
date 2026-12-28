import { toast } from 'sonner'
import type { MultiRepoRepositoryStatus } from '../../../../../../shared/project/source-control/multi-repo-source-control-types'
import { openSystemHttpLink } from '@/lib/browser/navigation/http-link-routing'
import type { Translate } from '@/i18n/use-translate'
import { redactSecretLike } from '../../../../../../shared/crash-reporting/crash-report-redaction'
import { errorMessage } from '../../../../../../shared/errors/error-message'
import { extractIpcErrorMessage } from '@/runtime/errors/ipc-error'

function redactedGitFailure(error: unknown): string {
  return redactSecretLike(extractIpcErrorMessage(error, errorMessage(error))).trim()
}

export async function commitSingleCompanionRepo(params: {
  worktreeId: string
  rootPath: string
  displayName: string
  message: string
  stagedOnly: boolean
  t: Translate
  onCommitted: () => void
  reload: () => Promise<void>
}): Promise<void> {
  const { worktreeId, rootPath, displayName, message, stagedOnly, t, onCommitted, reload } = params
  try {
    const res = await window.api.projects.commitCompanionMember({
      worktreeId,
      memberRootPath: rootPath,
      message,
      stageAllIfIndexEmpty: !stagedOnly
    })
    onCommitted()
    toast.success(
      t('sourceControl.multiRepo.committed', 'Committed {{name}} ({{hash}})', {
        name: displayName,
        hash: res.commitHash
      })
    )
    await reload()
  } catch (error) {
    const detail = redactedGitFailure(error)
    toast.error(
      t('sourceControl.multiRepo.commitFailed', 'Couldn’t commit {{name}}', {
        name: displayName
      }),
      detail ? { description: detail } : undefined
    )
  }
}

export async function pushSingleCompanionRepo(params: {
  worktreeId: string
  rootPath: string
  displayName: string
  t: Translate
  reload: () => Promise<void>
}): Promise<void> {
  const { worktreeId, rootPath, displayName, t, reload } = params
  try {
    const res = await window.api.projects.pushCompanionMember({
      worktreeId,
      memberRootPath: rootPath
    })
    toast.success(
      t('sourceControl.multiRepo.pushed', 'Pushed {{name}} to {{remote}} ({{branch}})', {
        name: displayName,
        remote: res.remote,
        branch: res.branch
      })
    )
    if (res.compareUrl) {
      await openSystemHttpLink(res.compareUrl)
    }
    await reload()
  } catch (error) {
    const detail = redactedGitFailure(error)
    toast.error(
      t('sourceControl.multiRepo.pushFailed', 'Couldn’t push {{name}}', {
        name: displayName
      }),
      detail ? { description: detail } : undefined
    )
  }
}

export async function commitBatchCompanionRepos(params: {
  worktreeId: string
  targetRepos: readonly MultiRepoRepositoryStatus[]
  message: string
  stagedOnly: boolean
  t: Translate
  onCommitted: () => void
  reload: () => Promise<void>
}): Promise<void> {
  const { worktreeId, targetRepos, message, stagedOnly, t, onCommitted, reload } = params
  const committedNames: string[] = []
  const failures: string[] = []
  for (const repo of targetRepos) {
    try {
      const res = await window.api.projects.commitCompanionMember({
        worktreeId,
        memberRootPath: repo.rootPath,
        message,
        stageAllIfIndexEmpty: !stagedOnly
      })
      committedNames.push(`${repo.displayName} (${res.commitHash})`)
    } catch (error) {
      failures.push(`${repo.displayName}: ${redactedGitFailure(error)}`)
    }
  }
  if (committedNames.length > 0) {
    onCommitted()
    toast.success(
      t('sourceControl.multiRepo.batchCommitted', 'Committed {{summary}}', {
        summary: committedNames.join(', ')
      })
    )
  }
  if (failures.length > 0) {
    toast.error(
      t('sourceControl.multiRepo.batchCommitFailed', 'Couldn’t commit some repositories'),
      { description: failures.join('\n') }
    )
  }
  await reload()
}

export async function pushBatchCompanionRepos(params: {
  worktreeId: string
  repos: readonly MultiRepoRepositoryStatus[]
  t: Translate
  reload: () => Promise<void>
}): Promise<void> {
  const { worktreeId, repos, t, reload } = params
  const pushedNames: string[] = []
  const failures: string[] = []
  for (const repo of repos) {
    try {
      const res = await window.api.projects.pushCompanionMember({
        worktreeId,
        memberRootPath: repo.rootPath
      })
      pushedNames.push(repo.displayName)
      if (res.compareUrl) {
        await openSystemHttpLink(res.compareUrl)
      }
    } catch (error) {
      failures.push(`${repo.displayName}: ${redactedGitFailure(error)}`)
    }
  }
  if (pushedNames.length > 0) {
    toast.success(
      t('sourceControl.multiRepo.batchPushed', 'Pushed {{repos}}', {
        repos: pushedNames.join(', ')
      })
    )
  }
  if (failures.length > 0) {
    toast.error(t('sourceControl.multiRepo.batchPushFailed', 'Couldn’t push some repositories'), {
      description: failures.join('\n')
    })
  }
  await reload()
}
