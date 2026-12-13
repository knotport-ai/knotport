import {
  getWorktreeExecutionHostId,
  type ExecutionHostId
} from '../../execution-host/execution-host'
import { composeWorktreeHostIdentity } from '../../worktree/host-qualified-identity'
import type { Worktree } from '../../worktree/types'
import type { WorktreeOccurrencePlan } from '../lineage/worktree-occurrence-plan'
import type { RepoOfWorktree, Row } from '../row-types'
import { getLaneHostWorktreeScope } from '../hosts/host-labels'
import { appendWorktreeRows } from './row-builders'
import type { SidebarOccurrenceSection } from './sidebar-row-plan-sections'

export type ActiveGroupWorkspace = {
  key: string
  groupId: string
  hostId: ExecutionHostId
  name: string
}

export function partitionGroupWorkspaces(
  worktrees: readonly Worktree[],
  active: ReadonlyMap<string, ActiveGroupWorkspace> | undefined,
  repoOf: RepoOfWorktree,
  defaultHostId: ExecutionHostId
) {
  const lanes = new Map<string, { group: ActiveGroupWorkspace; worktrees: Worktree[] }>()
  const claimed = new Set<Worktree>()
  if (active?.size) {
    for (const worktree of worktrees) {
      const hostId = getWorktreeExecutionHostId(worktree, repoOf(worktree), defaultHostId)
      const group = active.get(composeWorktreeHostIdentity(hostId, worktree.id))
      if (!group) {
        continue
      }
      const lane = lanes.get(group.key) ?? { group, worktrees: [] }
      lane.worktrees.push(worktree)
      lanes.set(group.key, lane)
      claimed.add(worktree)
    }
  }
  return { lanes, claimed }
}

export function groupWorkspaceSections(
  lanes: ReturnType<typeof partitionGroupWorkspaces>['lanes']
): SidebarOccurrenceSection[] {
  return [...lanes.values()].map(({ group, worktrees }) => ({
    key: group.key,
    group: { label: group.name, items: worktrees, repoIds: new Set() },
    items: worktrees
  }))
}

export function appendGroupWorkspaceSections(
  rows: Row[],
  args: {
    lanes: ReturnType<typeof partitionGroupWorkspaces>['lanes']
    repoOf: RepoOfWorktree
    defaultHostId: ExecutionHostId
    occurrencePlan: WorktreeOccurrencePlan<Worktree>
    collapsedGroups: Set<string>
    hostLabels?: ReadonlyMap<string, string>
  }
): void {
  for (const { group, worktrees } of args.lanes.values()) {
    rows.push({
      type: 'header',
      key: group.key,
      label: group.name,
      count: worktrees.length,
      icon: { kind: 'project' },
      botGroup: group,
      worktreeIds: worktrees.map(({ id }) => id),
      ...getLaneHostWorktreeScope(worktrees, [], args.repoOf, args.defaultHostId)
    })
    if (!args.collapsedGroups.has(group.key)) {
      appendWorktreeRows(rows, args.repoOf, args.occurrencePlan, {
        collapsedGroups: args.collapsedGroups,
        groupDepth: 0,
        sectionKey: group.key,
        hostContextLabelByWorktreeIdentity: args.hostLabels,
        alwaysShowProjectName: true
      })
    }
  }
}
