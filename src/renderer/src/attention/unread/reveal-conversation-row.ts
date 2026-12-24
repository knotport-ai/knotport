import { botSidebarVirtualScrollers } from '@/components/bots/bot-sidebar-virtual-scroll'
import { revealElementInScrollContainer } from '@/components/sidebar/worktree-list/navigation/worktree-sidebar-reveal'

/** Covers the sidebar opening and a section's unfold; past it, the row scrolls wherever it stands. */
const REVEAL_DEADLINE_MS = 1000

let frame: number | null = null

export function cancelConversationRowReveal(): void {
  if (frame !== null) {
    cancelAnimationFrame(frame)
    frame = null
  }
}

/** Scrolls a People or Groups row into view once its list has mounted and stopped growing. */
export function revealConversationRow(
  listKey: string,
  rowAttribute: string,
  id: string,
  onRevealed?: (row: HTMLElement) => void
): void {
  cancelConversationRowReveal()
  const deadline = performance.now() + REVEAL_DEADLINE_MS
  let height = 0
  const step = (): void => {
    frame = null
    const list = document.querySelector<HTMLElement>(
      `[data-bot-sidebar-list="${CSS.escape(listKey)}"]`
    )
    const row = list?.querySelector<HTMLElement>(`[${rowAttribute}="${CSS.escape(id)}"]`)
    const expired = performance.now() >= deadline
    const still = list !== null && list.clientHeight > 0 && list.clientHeight === height
    height = list?.clientHeight ?? 0
    if (list && row && (still || expired)) {
      revealElementInScrollContainer(list, row, 'smooth')
      onRevealed?.(row)
      return
    }
    if (expired) {
      return
    }
    if (list && !row && still) {
      // Rows far down the list render only near the viewport.
      botSidebarVirtualScrollers.get(list)?.(id)
    }
    frame = requestAnimationFrame(step)
  }
  frame = requestAnimationFrame(step)
}
