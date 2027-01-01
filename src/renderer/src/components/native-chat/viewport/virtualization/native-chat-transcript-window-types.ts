import type { VirtualItem } from '@tanstack/react-virtual'
import type { NativeChatAlignEdge } from './use-native-chat-viewport-align'

/** What the transcript's virtual window gives its rows, scroll owner and Find. */
export type NativeChatTranscriptWindow = {
  virtualItems: VirtualItem[]
  /** Where any row starts now, drawn or not, in scroll coordinates. */
  readRowStart: (index: number) => number | null
  /** Whether the row this element is in still ends above the view by its last measured height. What it
   *  grows by is then made up for as a whole, once it is measured. */
  isRowAboveReader: (element: Element) => boolean
  totalSize: number
  scrollMargin: number
  sizerRef: (node: HTMLDivElement | null) => void
  measureRow: React.RefCallback<HTMLDivElement>
  /** Scroll so this element's top meets the top of the viewport. */
  alignToViewportTop: (element: HTMLElement, edge?: NativeChatAlignEdge, inset?: number) => void
  /** Whether a jump is still settling as its target row is measured. */
  isAlignPending: () => boolean
  /** A reader gesture releases the jump's target. */
  cancelAlign: () => void
  releaseEndPin: () => void
  /** Pin through the virtualizer’s scroll owner to avoid competing writes; its last-row end includes trailing chrome. */
  scrollToEnd: () => void
  /** Restore a detached reader offset through the virtualizer's scroll owner. */
  restoreScrollOffset: (offset: number) => void
  markProgrammaticScroll: (offset: number) => void
  /** True when this scroll event is the echo of a registered application write. */
  consumeProgrammaticScroll: (event: Event) => boolean
  /** Rebase a pending end reconcile while the reader takes over this frame. */
  reconcileReaderScroll: (isTakingOver: boolean) => void
  /** Put the reader back on a message after Find folds or unfolds the transcript. */
  restoreFindAnchor: (messageId: string, offset: number) => void
  unfoldedForFind: boolean
}
