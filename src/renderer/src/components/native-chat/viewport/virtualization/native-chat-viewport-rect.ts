import { observeElementRect } from '@tanstack/react-virtual'

/** A pane can mount before it has a height. Without one the virtualizer returns no rows at all,
 * not even the pinned tail, so assume a modest viewport until the first positive measurement. */
const INITIAL_RECT = { width: 0, height: 600 }

/** The fitted dock can briefly take the entire pane. A zero height bypasses the range extractor (including the live
 * tail), leaving only spacers on restore, so keep the last measured window until the scroller has room again. */
const observeRoomyRect: typeof observeElementRect = (instance, notify) =>
  observeElementRect(instance, (rect) => {
    if (rect.height > 0) {
      notify(rect)
    }
  })

/** How the virtualizer learns the pane's size. */
export const PANE_RECT_OPTIONS = {
  initialRect: INITIAL_RECT,
  observeElementRect: observeRoomyRect
}
