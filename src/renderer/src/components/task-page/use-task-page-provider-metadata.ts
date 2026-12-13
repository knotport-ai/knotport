import type { TaskPageResumeRestorationModel } from './use-task-page-resume-restoration'
import { useState, useEffect } from 'react'
import type { LinearTeam } from '../../../../shared/linear/workspace-types'
export function useTaskPageProviderMetadata(model: TaskPageResumeRestorationModel) {
  const {
    getCachedLinearTeams,
    listLinearTeams,
    linearConnected,
    selectedLinearWorkspaceId,
    taskSource,
    linearTaskSourceContext,
    taskResumeApplied
  } = model
  // Fetch all teams; the current issue window may contain only a subset.
  const [availableTeams, setAvailableTeams] = useState<LinearTeam[]>([])
  const [linearTeamRefreshNonce, setLinearTeamRefreshNonce] = useState(0)
  useEffect(() => {
    if (!taskResumeApplied) {
      return
    }
    if (taskSource !== 'linear' || !linearConnected) {
      setAvailableTeams([])
      return
    }
    let cancelled = false
    const cachedTeams = getCachedLinearTeams(selectedLinearWorkspaceId, {
      sourceContext: linearTaskSourceContext
    })
    // On workspace switch, replace prior teams with that workspace’s cache while fetching.
    setAvailableTeams(cachedTeams ?? [])
    void listLinearTeams(selectedLinearWorkspaceId, {
      sourceContext: linearTaskSourceContext
    })
      .then((teams) => {
        if (!cancelled) {
          setAvailableTeams(teams)
        }
      })
      .catch(() => {
        if (!cancelled) {
          console.warn('[TaskPage] Failed to fetch Linear teams')
        }
      })
    return () => {
      cancelled = true
    }
  }, [
    taskSource,
    linearConnected,
    selectedLinearWorkspaceId,
    linearTeamRefreshNonce,
    taskResumeApplied,
    getCachedLinearTeams,
    listLinearTeams,
    linearTaskSourceContext
  ])

  // Why: fetch GitLab Issues and MRs separately so errors stay isolated per tab (mirrors GitHub's split endpoints).
  const nextModel = model as typeof model & {
    availableTeams: typeof availableTeams
    setAvailableTeams: typeof setAvailableTeams
    linearTeamRefreshNonce: typeof linearTeamRefreshNonce
    setLinearTeamRefreshNonce: typeof setLinearTeamRefreshNonce
  }
  nextModel.availableTeams = availableTeams
  nextModel.setAvailableTeams = setAvailableTeams
  nextModel.linearTeamRefreshNonce = linearTeamRefreshNonce
  nextModel.setLinearTeamRefreshNonce = setLinearTeamRefreshNonce
  return nextModel
}
export type TaskPageProviderMetadataModel = ReturnType<typeof useTaskPageProviderMetadata>
