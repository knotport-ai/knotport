// Dragging the favorites into any order, with the press, threshold and Escape of the right sidebar's sortable tabs.
import {
  PointerSensor,
  type Announcements,
  type Modifier,
  type UniqueIdentifier
} from '@dnd-kit/core'
import type { PointerEvent } from 'react'
import type { Translate } from '@/i18n/use-translate'
import type { SidebarStarKey } from '../../../../../shared/sidebar-list/sidebar-pages'
import { clamp } from './sidebar-motion'

/** A press moves its tile once it has gone this far; a shorter wobble is still a click. */
export const FAVORITE_DRAG_DISTANCE = 5

/** The pointer sensor, except that a Control-click, the Mac's right-click, only opens the menu. */
export class FavoritePointerSensor extends PointerSensor {
  static override activators = [
    {
      eventName: 'onPointerDown' as const,
      handler: ({ nativeEvent }: PointerEvent): boolean =>
        nativeEvent.isPrimary && nativeEvent.button === 0 && !nativeEvent.ctrlKey
    }
  ]
}

/** Keeps a dragged tile inside the grid, so it never floats over the toolbar or the title bar. */
export const keepInGrid: Modifier = ({ transform, draggingNodeRect, containerNodeRect }) =>
  draggingNodeRect && containerNodeRect
    ? {
        ...transform,
        x: clamp(
          transform.x,
          containerNodeRect.left - draggingNodeRect.left,
          containerNodeRect.right - draggingNodeRect.right
        ),
        y: clamp(
          transform.y,
          containerNodeRect.top - draggingNodeRect.top,
          containerNodeRect.bottom - draggingNodeRect.bottom
        )
      }
    : transform

type Tile = { star: SidebarStarKey; name: string }

/** Where a tile sits, counted from one, as the announcements read it. */
function favoritePosition(
  tiles: readonly Tile[],
  star: UniqueIdentifier
): { position: number; total: number } {
  return { position: tiles.findIndex((tile) => tile.star === star) + 1, total: tiles.length }
}

/** What a screen reader hears after Move left or Move right put a tile at `index`. */
export function favoriteMovedAnnouncement(
  name: string,
  index: number,
  total: number,
  t: Translate
): string {
  return t('sidebar.star.moved', 'Moved {{name}} to position {{position}} of {{total}}', {
    name,
    position: index + 1,
    total
  })
}

/** Screen-reader announcements for dragging a tile. A drop lands where the tile it is over stood. */
export function favoritesDragAnnouncements(tiles: readonly Tile[], t: Translate): Announcements {
  const name = (star: UniqueIdentifier): string =>
    tiles.find((tile) => tile.star === star)?.name ?? ''
  return {
    onDragStart: ({ active }) =>
      t('sidebar.star.dragStart', 'Picked up {{name}}', { name: name(active.id) }),
    onDragOver: ({ active, over }) =>
      over
        ? t('sidebar.star.dragOver', '{{name}} at position {{position}} of {{total}}', {
            name: name(active.id),
            ...favoritePosition(tiles, over.id)
          })
        : undefined,
    onDragEnd: ({ active, over }) =>
      t('sidebar.star.dragEnd', 'Dropped {{name}} at position {{position}} of {{total}}', {
        name: name(active.id),
        ...favoritePosition(tiles, (over ?? active).id)
      }),
    onDragCancel: ({ active }) =>
      t('sidebar.star.dragCancel', 'Cancelled moving {{name}}', { name: name(active.id) })
  }
}
