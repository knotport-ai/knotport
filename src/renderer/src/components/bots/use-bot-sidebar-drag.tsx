import React, { useCallback, useMemo } from 'react'
import { toast } from 'sonner'
import { callBotRpc } from '@/lib/bot-hosts'
import { updateBot } from '@/lib/bot-catalog'
import { readBotHostState } from '@/lib/bot-catalog-snapshot'
import { useFloatingProjectGroupHeaderDrag } from '@/components/sidebar/worktree-list/drag/use-floating-project-group-header-drag'
import {
  ROOT_PROJECT_GROUP_HEADER_BUCKET,
  type ProjectGroupHeaderDragItem
} from '@/components/sidebar/worktree-list/drag/project-group-header-drop'
import { WorktreeSidebarDropIndicator } from '@/components/sidebar/worktree-list/drag/WorktreeSidebarDropIndicator'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { BotSidebarEntry } from '../../../../shared/bots/bot-sidebar-entries'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { BotSidebarEntryDrag } from './BotSidebarEntry'
import { botErrorMessage } from './bot-presentation'

type Entry = BotSidebarEntry<Bot, BotGroup, FolderWorkspace>

/** Reorders one sidebar list, Bots or Groups, through the project-group header drag: one root
 *  bucket, each row's order saved on its host. */
export function useBotSidebarDrag(
  entries: readonly Entry[],
  listRef: React.RefObject<HTMLDivElement | null>
): {
  draggingId: string | null
  /** The drag of the row at `index` in `entries`. */
  rowDrag: (id: string, index: number) => BotSidebarEntryDrag
  /** Where the dragged row will land, while one is dragging. */
  indicator: React.ReactNode
} {
  const idsByBucket = useMemo(
    () => new Map([[ROOT_PROJECT_GROUP_HEADER_BUCKET, entries.map(({ id }) => id)]]),
    [entries]
  )
  const dragItemById = useMemo(
    () =>
      new Map<string, ProjectGroupHeaderDragItem>(
        // An entry never placed takes no order, so the first drop writes one for every entry.
        entries.map((entry) => [
          entry.id,
          {
            parentGroupId: null,
            tabOrder: (entry.kind === 'bot' ? entry.bot : entry.group).sidebarOrder ?? -1
          }
        ])
      ),
    [entries]
  )
  const commitOrder = useCallback(
    (id: string, sidebarOrder: number) => {
      const entry = entries.find((candidate) => candidate.id === id)
      // A disconnected server's rows keep their place; a first drop doesn't write to them.
      if (
        !entry ||
        readBotHostState((entry.kind === 'bot' ? entry.bot : entry.group).hostId) !== 'live'
      ) {
        return
      }
      const saved =
        entry.kind === 'group'
          ? callBotRpc(entry.group, 'bots.groups.reorder', {
              groupId: entry.group.id,
              sidebarOrder
            })
          : updateBot(entry.bot, { sidebarOrder })
      saved.catch((error: unknown) => toast.error(botErrorMessage(error)))
    },
    [entries]
  )
  const { state, onHandlePointerDown } = useFloatingProjectGroupHeaderDrag({
    sidebarProjectGroupHeaderIdsByBucket: idsByBucket,
    projectGroupById: dragItemById,
    onCommitProjectGroupTabOrder: commitOrder,
    getScrollContainer: () => listRef.current
  })
  // One handler per row while the rows and the drag's handler stand, so memoized rows see the same drag.
  const pointerDownById = useMemo(
    () =>
      new Map(
        entries.map(({ id }): [string, BotSidebarEntryDrag['onPointerDown']] => [
          id,
          (event) => onHandlePointerDown(event, id)
        ])
      ),
    [entries, onHandlePointerDown]
  )
  const rowDrag = useCallback(
    (id: string, index: number): BotSidebarEntryDrag => ({
      index,
      dragging: state.draggingGroupId === id,
      settling: state.draggingGroupId !== null,
      offset: state.previewOffsetsById?.get(id) ?? 0,
      onPointerDown:
        pointerDownById.get(id) ??
        ((event: React.PointerEvent<HTMLElement>) => onHandlePointerDown(event, id))
    }),
    [state, pointerDownById, onHandlePointerDown]
  )
  return {
    draggingId: state.draggingGroupId,
    rowDrag,
    indicator:
      state.draggingGroupId !== null && state.dropIndicatorY !== null ? (
        <WorktreeSidebarDropIndicator y={state.dropIndicatorY} />
      ) : null
  }
}
