import type {
  GitHubProjectOwnerType,
  GitHubProjectSettings
} from '../../../../../shared/github/projects/project-types'
import {
  githubProjectHost,
  githubProjectIdentityKey
} from '../../../../../shared/github/projects/project-identity'

export type ResolvedProjectSelection = {
  owner: string
  ownerType: GitHubProjectOwnerType
  projectNumber: number
  host?: string
  viewId?: string
}

export type ProjectPickerChoice = {
  owner: string
  ownerType: GitHubProjectOwnerType
  number: number
  host?: string
  title?: string
  viewNumber?: number
}

/** Opening a project makes it active, first in Recent (kept to 10), and remembers its view. */
export function withProjectSelected(
  previous: GitHubProjectSettings,
  selection: ResolvedProjectSelection,
  openedAt: string = new Date().toISOString()
): GitHubProjectSettings {
  const key = githubProjectIdentityKey({
    owner: selection.owner,
    ownerType: selection.ownerType,
    number: selection.projectNumber,
    host: selection.host
  })
  const recent = [
    {
      owner: selection.owner,
      ownerType: selection.ownerType,
      number: selection.projectNumber,
      host: githubProjectHost(selection.host),
      lastOpenedAt: openedAt
    },
    ...previous.recent.filter((entry) => githubProjectIdentityKey(entry) !== key)
  ].slice(0, 10)
  return {
    ...previous,
    recent,
    lastViewByProject: selection.viewId
      ? { ...previous.lastViewByProject, [key]: { viewId: selection.viewId } }
      : previous.lastViewByProject,
    activeProject: {
      owner: selection.owner,
      ownerType: selection.ownerType,
      number: selection.projectNumber,
      host: githubProjectHost(selection.host)
    }
  }
}
