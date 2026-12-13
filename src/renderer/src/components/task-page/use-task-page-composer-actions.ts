import type { TaskPageLinearCollectionEffectsModel } from './linear/projects/use-task-page-linear-collection-effects'
import { useCallback } from 'react'
import type { LinearIssue } from '../../../../shared/linear/issue-types'
import type { LinearWorkspaceSelection } from '../../../../shared/linear/workspace-types'

import { handoffTaskToBot } from '@/components/bots/use-worktree-bot'
import { useAppStore } from '@/store'
import { openLinearIssueWorkspaceOrStart } from '@/lib/work-items/linear/linear-issue-workspace-open'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { shouldHideTaskPageListChrome } from './task-page-list-chrome-visibility'
import { useTaskPageAddProject } from './source-selection/use-task-page-add-project'
export function useTaskPageComposerActions(model: TaskPageLinearCollectionEffectsModel) {
  const {
    setTaskResumeState,
    updateSettings,
    selectLinearWorkspace,
    listLinearTeams,
    checkLinearConnection,
    selectedLinearWorkspaceId,
    taskSource,
    gitlabDialogItem,
    dialogWorkItem,
    selectedLinearIssue,
    clearSelectedLinearIssue,
    linearMode,
    setLinearIssues,
    setLinearLoading,
    setLinearError,
    setLinearRefreshNonce,
    setLinearProjectsResult,
    setLinearProjectsError,
    selectedLinearProject,
    setSelectedLinearProject,
    setSelectedLinearProjectDetail,
    setLinearProjectDetailError,
    setLinearProjectTab,
    setLinearProjectIssuesResult,
    setLinearCustomViewsResult,
    setLinearCustomViewsError,
    selectedLinearCustomView,
    setSelectedLinearCustomView,
    setLinearProjectParentView,
    setLinearCustomViewIssuesResult,
    setLinearCustomViewProjectsResult,
    setLinearCustomViewContentsError,
    linearContextResumeAttemptedRef,
    setAvailableTeams,
    setLinearTeamRefreshNonce,
    setLinearTeamSelection,
    setRepoSelection
  } = model
  const {
    addProjectMounted,
    addProjectController,
    handleOpenAddProject,
    handleLaunchAddProjectAction
  } = useTaskPageAddProject({
    setRepoSelection,
    updateSettings
  })
  const openComposerForLinearItem = useCallback((issue: LinearIssue): void => {
    void handoffTaskToBot({
      title: issue.title,
      url: issue.url,
      identifier: issue.identifier
    })
  }, [])
  const handleUseLinearItem = useCallback(
    (issue: LinearIssue): void => {
      useAppStore.getState().recordFeatureInteraction('linear-tasks')
      openComposerForLinearItem(issue)
    },
    [openComposerForLinearItem]
  )
  const handleOpenOrUseLinearItem = useCallback(
    (issue: LinearIssue): void => {
      if (openLinearIssueWorkspaceOrStart(issue, () => handleUseLinearItem(issue)) === 'opened') {
        useAppStore.getState().recordFeatureInteraction('linear-tasks')
      }
    },
    [handleUseLinearItem]
  )
  const handleLinearWorkspaceChange = useCallback(
    (workspaceId: LinearWorkspaceSelection): void => {
      clearSelectedLinearIssue()
      setSelectedLinearProject(null)
      setSelectedLinearProjectDetail(null)
      setSelectedLinearCustomView(null)
      setLinearProjectParentView(null)
      setLinearProjectTab('overview')
      setLinearProjectsResult({
        items: []
      })
      setLinearCustomViewsResult({
        items: []
      })
      setLinearProjectIssuesResult({
        items: []
      })
      setLinearCustomViewIssuesResult({
        items: []
      })
      setLinearCustomViewProjectsResult({
        items: []
      })
      setLinearProjectDetailError(null)
      setLinearProjectsError(null)
      setLinearCustomViewsError(null)
      setLinearCustomViewContentsError(null)
      setTaskResumeState({
        linearMode,
        linearContext: undefined
      })
      linearContextResumeAttemptedRef.current = false
      setLinearIssues([])
      setLinearError(null)
      setLinearLoading(true)
      void selectLinearWorkspace(workspaceId)
        .then(() => {
          setLinearTeamRefreshNonce((n) => n + 1)
        })
        .catch(() => {
          setLinearLoading(false)
          toast.error(
            translate('auto.components.TaskPage.d0d570b306', 'Failed to switch Linear workspace.')
          )
        })
    },
    [
      clearSelectedLinearIssue,
      linearMode,
      selectLinearWorkspace,
      setTaskResumeState,
      linearContextResumeAttemptedRef,
      setSelectedLinearProjectDetail,
      setLinearProjectTab,
      setLinearProjectsError,
      setLinearProjectsResult,
      setLinearCustomViewIssuesResult,
      setLinearCustomViewsError,
      setSelectedLinearProject,
      setSelectedLinearCustomView,
      setLinearTeamRefreshNonce,
      setLinearProjectParentView,
      setLinearProjectIssuesResult,
      setLinearCustomViewsResult,
      setLinearCustomViewProjectsResult,
      setLinearError,
      setLinearLoading,
      setLinearProjectDetailError,
      setLinearCustomViewContentsError,
      setLinearIssues
    ]
  )
  const handleLinearTeamSelectionChange = useCallback(
    (next: ReadonlySet<string>, persisted: string[] | null): void => {
      setLinearTeamSelection(new Set(next))
      void updateSettings({
        defaultLinearTeamSelection: persisted
      }).catch(() => {
        toast.error(
          translate('auto.components.TaskPage.3f594861a5', 'Failed to save team selection.')
        )
      })
    },
    [updateSettings, setLinearTeamSelection]
  )
  const handleLinearScopeOpen = useCallback((): void => {
    void checkLinearConnection(true)
    void listLinearTeams(selectedLinearWorkspaceId, {
      force: true
    })
      .then((teams) => {
        setAvailableTeams(teams)
      })
      .catch(() => {
        console.warn('[TaskPage] Failed to refresh Linear teams')
      })
  }, [checkLinearConnection, listLinearTeams, selectedLinearWorkspaceId, setAvailableTeams])
  const handleLinearAccessConnected = useCallback((): void => {
    setLinearTeamRefreshNonce((n) => n + 1)
    setLinearRefreshNonce((n) => n + 1)
  }, [setLinearTeamRefreshNonce, setLinearRefreshNonce])
  const taskPageListChromeHidden = shouldHideTaskPageListChrome({
    taskSource,
    hasGitHubDetail: Boolean(dialogWorkItem),
    hasGitLabDetail: Boolean(gitlabDialogItem),
    hasLinearIssueDetail: Boolean(selectedLinearIssue),
    hasLinearProjectContext: Boolean(selectedLinearProject),
    hasLinearViewContext: Boolean(selectedLinearCustomView)
  })
  const nextModel = model as typeof model & {
    openComposerForLinearItem: typeof openComposerForLinearItem
    handleUseLinearItem: typeof handleUseLinearItem
    handleOpenOrUseLinearItem: typeof handleOpenOrUseLinearItem
    handleLinearWorkspaceChange: typeof handleLinearWorkspaceChange
    handleLinearTeamSelectionChange: typeof handleLinearTeamSelectionChange
    handleLinearScopeOpen: typeof handleLinearScopeOpen
    handleLinearAccessConnected: typeof handleLinearAccessConnected
    taskPageListChromeHidden: typeof taskPageListChromeHidden
    addProjectMounted: typeof addProjectMounted
    addProjectController: typeof addProjectController
    handleOpenAddProject: typeof handleOpenAddProject
    handleLaunchAddProjectAction: typeof handleLaunchAddProjectAction
  }
  nextModel.openComposerForLinearItem = openComposerForLinearItem
  nextModel.handleUseLinearItem = handleUseLinearItem
  nextModel.handleOpenOrUseLinearItem = handleOpenOrUseLinearItem
  nextModel.handleLinearWorkspaceChange = handleLinearWorkspaceChange
  nextModel.handleLinearTeamSelectionChange = handleLinearTeamSelectionChange
  nextModel.handleLinearScopeOpen = handleLinearScopeOpen
  nextModel.handleLinearAccessConnected = handleLinearAccessConnected
  nextModel.taskPageListChromeHidden = taskPageListChromeHidden
  nextModel.addProjectMounted = addProjectMounted
  nextModel.addProjectController = addProjectController
  nextModel.handleOpenAddProject = handleOpenAddProject
  nextModel.handleLaunchAddProjectAction = handleLaunchAddProjectAction
  return nextModel
}
export type TaskPageComposerActionsModel = ReturnType<typeof useTaskPageComposerActions>
