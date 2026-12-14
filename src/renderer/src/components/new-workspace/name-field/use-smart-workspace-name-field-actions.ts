import { useCallback } from 'react'
import { lookupGitHubWorkItemByOwnerRepoForSource } from '@/lib/work-items/github/github-work-item-source-lookup'
import type { GitHubWorkItem } from '../../../../../shared/github/work-items/work-item-types'
import { buildTaskSourceContextFromRepo } from '../../../../../shared/work-items/task-source-context'
import type {
  RepoOption,
  RowEntry,
  SmartWorkspaceNameFieldProps
} from './smart-workspace-name-field-model'
import { getRepoSlugCached, sameSlug } from '../source-search/smart-workspace-repo-slug'
import type { useWorkItemSourceSearch } from '../source-search/use-work-item-source-search'
import type { useSmartWorkspaceFieldFocusControls } from './use-smart-workspace-field-focus-controls'
import { useAppStore } from '@/store/index'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'

type Foundation = ReturnType<typeof useWorkItemSourceSearch> &
  SmartWorkspaceNameFieldProps &
  ReturnType<typeof useSmartWorkspaceFieldFocusControls>

export function useSmartWorkspaceNameFieldActions(foundation: Foundation) {
  const {
    onBranchSelect,
    onGitHubItemSelect,
    onGitLabItemSelect,
    onLinearIssueSelect,
    onValueChange,
    setOpen,
    selectedSource,
    crossRepoPrompt,
    handledCrossRepoUrlRef,
    debouncedQuery,
    setGithubLoading,
    onRepoChange,
    setCrossRepoPrompt,
    selectedRepo,
    allowCrossRepoProjectAdd,
    repoSlugCacheRef
  } = foundation
  const addRepo = useAppStore((s) => s.addRepo)

  const handleSelect = useCallback(
    (row: RowEntry) => {
      // Why: held rows remain selectable while the live query leads debounce.
      if (row.kind === 'use-name' || row.kind === 'create-branch') {
        onValueChange(row.name)
      } else if (row.kind === 'github') {
        onGitHubItemSelect(row.item)
      } else if (row.kind === 'gitlab') {
        onGitLabItemSelect?.(row.item)
      } else if (row.kind === 'branch') {
        onBranchSelect(row.refName, row.localBranchName)
      } else {
        onLinearIssueSelect(row.issue)
      }
      setOpen(false)
    },
    [
      onBranchSelect,
      onGitHubItemSelect,
      onGitLabItemSelect,
      onLinearIssueSelect,
      onValueChange,
      setOpen
    ]
  )
  const openSelectedSource = useCallback((): void => {
    if (selectedSource?.url) {
      openAppHttpLink(selectedSource.url)
    }
  }, [selectedSource?.url])
  const acceptGitHubLink = useCallback(
    async (targetRepo: RepoOption): Promise<void> => {
      if (!crossRepoPrompt) {
        return
      }
      handledCrossRepoUrlRef.current = debouncedQuery.trim()
      setGithubLoading(true)
      try {
        const sourceContext = buildTaskSourceContextFromRepo({
          provider: 'github',
          projectId: targetRepo.id,
          repo: targetRepo
        })
        const item = await lookupGitHubWorkItemByOwnerRepoForSource({
          repoPath: targetRepo.path,
          repoId: targetRepo.id,
          sourceContext,
          owner: crossRepoPrompt.link.slug.owner,
          repo: crossRepoPrompt.link.slug.repo,
          ...(crossRepoPrompt.link.slug.host ? { host: crossRepoPrompt.link.slug.host } : {}),
          number: crossRepoPrompt.link.number,
          type: crossRepoPrompt.link.type
        })
        if (!item) {
          return
        }
        onRepoChange(targetRepo.id)
        onGitHubItemSelect({ ...item, repoId: targetRepo.id } as GitHubWorkItem)
        setOpen(false)
        setCrossRepoPrompt(null)
      } finally {
        setGithubLoading(false)
      }
    },
    [
      crossRepoPrompt,
      debouncedQuery,
      handledCrossRepoUrlRef,
      onGitHubItemSelect,
      onRepoChange,
      setCrossRepoPrompt,
      setGithubLoading,
      setOpen
    ]
  )
  const handleUseCurrentRepo = useCallback(async (): Promise<void> => {
    if (!selectedRepo) {
      return
    }
    setCrossRepoPrompt(null)
    await acceptGitHubLink(selectedRepo)
  }, [acceptGitHubLink, selectedRepo, setCrossRepoPrompt])
  const handleAddMatchingRepo = useCallback(async (): Promise<void> => {
    if (!crossRepoPrompt || !allowCrossRepoProjectAdd) {
      return
    }
    const added = await addRepo()
    if (!added) {
      return
    }
    const sourceContext = buildTaskSourceContextFromRepo({
      provider: 'github',
      projectId: added.id,
      repo: added
    })
    const slug = await getRepoSlugCached(added, sourceContext, repoSlugCacheRef.current)
    if (slug && sameSlug(slug, crossRepoPrompt.link.slug)) {
      await acceptGitHubLink(added)
    }
  }, [acceptGitHubLink, addRepo, allowCrossRepoProjectAdd, crossRepoPrompt, repoSlugCacheRef])
  const dismissCrossRepoPrompt = useCallback((): void => {
    handledCrossRepoUrlRef.current = debouncedQuery.trim()
    setCrossRepoPrompt(null)
  }, [debouncedQuery, handledCrossRepoUrlRef, setCrossRepoPrompt])

  return {
    handleSelect,
    openSelectedSource,
    acceptGitHubLink,
    handleUseCurrentRepo,
    handleAddMatchingRepo,
    dismissCrossRepoPrompt
  }
}
