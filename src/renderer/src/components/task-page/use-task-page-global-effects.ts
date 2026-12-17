import type { TaskPageLinearIssueCreationModel } from './linear/creation/use-task-page-linear-issue-creation'
import { useEffect } from 'react'
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'
import { hasVisibleOverlay } from '@/lib/overlay-interaction/visible-overlay'
import { useTaskPagePreflightRetry } from './use-task-page-preflight-retry'
import { shouldRefreshTaskPagePreflight } from './task-page-preflight-ttl'

function isTextEntryTarget(target: HTMLElement): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    target.isContentEditable
  )
}

// Why: Esc on a focused control outside Tasks (e.g. a sidebar note button) must not leave the task page.
function isTaskPageEscapeTarget(target: HTMLElement): boolean {
  return (
    target === document.body ||
    target === document.documentElement ||
    target.closest('[data-task-page]') !== null
  )
}

export function useTaskPageGlobalEffects(model: TaskPageLinearIssueCreationModel) {
  const {
    taskPageActive,
    closeTaskPage,
    closeTaskDetailPage,
    taskSource,
    activeModal,
    linearStatusContextKey,
    checkLinearConnection,
    refreshPreflightStatus,
    preflightStatusChecked,
    preflightStatusCurrent,
    preflightStatusLoading,
    expectedPreflightContextKey,
    providerRuntimeContextKey,
    linearStatusReady,
    githubListPending,
    tasksRefreshing,
    tasksFiltering,
    dialogWorkItem,
    newIssueOpen,
    selectedLinearIssue,
    newLinearIssueOpen
  } = model
  const githubTasksBusy = githubListPending || tasksRefreshing || tasksFiltering
  // Let the active detail or its nested controls handle Escape first.
  const detailPageOpen =
    (taskSource === 'github' && Boolean(dialogWorkItem)) ||
    (taskSource === 'linear' && Boolean(selectedLinearIssue))
  useEffect(() => {
    // Why: when a modal is open or Tasks is warm-kept in the background, do not claim Esc.
    if (!taskPageActive || newIssueOpen || newLinearIssueOpen || activeModal !== 'none') {
      return
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') {
        return
      }
      const target = event.target
      if (!(target instanceof HTMLElement) || !isTaskPageEscapeTarget(target)) {
        return
      }

      if (detailPageOpen) {
        // Why: fields (reply, description, mentions) and overlays on the detail own Esc; the
        // router runs first in capture, so blurring here would also trigger their cancel.
        if (event.defaultPrevented || isTextEntryTarget(target) || hasVisibleOverlay()) {
          return
        }
        event.preventDefault()
        closeTaskDetailPage()
        return
      }

      // Why: open menus/popovers/selects own Esc; capture-phase leave would steal it from Radix.
      if (hasVisibleOverlay()) {
        return
      }

      // Esc first blurs input; leave the page only when focus is outside one.
      if (isTextEntryTarget(target)) {
        event.preventDefault()
        target.blur()
        return
      }
      event.preventDefault()
      closeTaskPage()
    }
    addAppKeyListener('keydown', onKeyDown)
    return () => removeAppKeyListener('keydown', onKeyDown)
  }, [
    activeModal,
    closeTaskDetailPage,
    closeTaskPage,
    detailPageOpen,
    newIssueOpen,
    newLinearIssueOpen,
    taskPageActive
  ])
  useEffect(() => {
    if (!taskPageActive) {
      return
    }
    if (
      shouldRefreshTaskPagePreflight({
        contextKey: expectedPreflightContextKey,
        preflightStatusCurrent,
        preflightStatusChecked
      })
    ) {
      void refreshPreflightStatus()
    }
  }, [
    expectedPreflightContextKey,
    preflightStatusChecked,
    preflightStatusCurrent,
    refreshPreflightStatus,
    taskPageActive
  ])
  useTaskPagePreflightRetry(
    model.taskSourceHostAvailability,
    model.runtimeTaskSourceHostIds,
    preflightStatusLoading,
    refreshPreflightStatus,
    model.retryRuntimePreflight
  )
  useEffect(() => {
    if (taskPageActive && !linearStatusReady) {
      void checkLinearConnection()
    }
  }, [
    checkLinearConnection,
    linearStatusContextKey,
    linearStatusReady,
    providerRuntimeContextKey,
    taskPageActive
  ])

  const nextModel = model as typeof model & {
    githubTasksBusy: typeof githubTasksBusy
  }
  nextModel.githubTasksBusy = githubTasksBusy
  return nextModel
}
export type TaskPageGlobalEffectsModel = ReturnType<typeof useTaskPageGlobalEffects>
