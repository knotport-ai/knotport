import { useCallback, useMemo, useState, type Dispatch, type SetStateAction } from 'react'
import { toast } from 'sonner'
import { useAppStore } from '@/store/index'
import type {
  AddProjectMenuAction,
  AddRepoDialogEntryRequest
} from '@/components/sidebar/project-admission/dialog/add-repo-dialog-types'
import { useAddRepoHostSelection } from '@/components/sidebar/project-admission/host-selection/use-add-repo-host-selection'
import type { AddRepoDialogHostedController } from '@/components/sidebar/project-admission/host-selection/use-add-repo-hosted-controller'
import { launchAddProjectMenuAction } from '@/components/sidebar/project-admission/menu/launch-add-project-menu-action'

const NOOP_SET_STEP = (): void => {}

/** Host the canonical AddRepoDialog inside Tasks so adding a project stays on Tasks and refreshes selection immediately. */
export function useTaskPageAddProject({
  setRepoSelection,
  updateSettings
}: {
  setRepoSelection: Dispatch<SetStateAction<ReadonlySet<string>>>
  updateSettings: ReturnType<typeof useAppStore.getState>['updateSettings']
}): {
  addProjectMounted: boolean
  addProjectController: AddRepoDialogHostedController
  handleOpenAddProject: () => void
  handleLaunchAddProjectAction: (action: AddProjectMenuAction) => void
} {
  const [addProjectOpen, setAddProjectOpen] = useState(false)
  const [addProjectMounted, setAddProjectMounted] = useState(false)
  const [addProjectEntryRequest, setAddProjectEntryRequest] =
    useState<AddRepoDialogEntryRequest | null>(null)
  const hostSelection = useAddRepoHostSelection({
    isOpen: true,
    setStep: NOOP_SET_STEP
  })

  const handleOpenAddProject = useCallback((): void => {
    setAddProjectEntryRequest(null)
    setAddProjectMounted(true)
    setAddProjectOpen(true)
  }, [])

  const handleOpenAddProjectEntryRequest = useCallback(
    (request: AddRepoDialogEntryRequest): void => {
      setAddProjectEntryRequest(request)
      setAddProjectMounted(true)
      setAddProjectOpen(true)
    },
    []
  )

  const handleLaunchAddProjectAction = useCallback(
    (action: AddProjectMenuAction): void => {
      const targetHostId = hostSelection.selectedHostId
      if (!targetHostId) {
        handleOpenAddProject()
        return
      }
      launchAddProjectMenuAction({
        action,
        hostId: targetHostId,
        onOpenEntryRequest: handleOpenAddProjectEntryRequest
      }).catch((err: unknown) => {
        toast.error(err instanceof Error ? err.message : String(err))
      })
    },
    [handleOpenAddProject, handleOpenAddProjectEntryRequest, hostSelection.selectedHostId]
  )

  const handleProjectAdded = useCallback(
    (repoId: string): void => {
      setRepoSelection((current) => {
        if (current.has(repoId)) {
          return current
        }
        const next = new Set(current)
        next.add(repoId)
        return next
      })
      // Keep explicit persisted selections aligned with the newly added project; null stays sticky-all.
      const persisted = useAppStore.getState().settings?.defaultRepoSelection
      if (Array.isArray(persisted) && !persisted.includes(repoId)) {
        void updateSettings({
          defaultRepoSelection: [...persisted, repoId]
        }).catch(() => {})
      }
    },
    [setRepoSelection, updateSettings]
  )

  const addProjectController = useMemo<AddRepoDialogHostedController>(
    () => ({
      open: addProjectOpen,
      onOpenChange: setAddProjectOpen,
      entryRequest: addProjectEntryRequest,
      onProjectAdded: handleProjectAdded
    }),
    [addProjectEntryRequest, addProjectOpen, handleProjectAdded]
  )

  return {
    addProjectMounted,
    addProjectController,
    handleOpenAddProject,
    handleLaunchAddProjectAction
  }
}
