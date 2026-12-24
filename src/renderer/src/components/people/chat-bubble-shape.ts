// Bubble geometry shared by every chat transcript: a run of messages from one author reads as a
// single stack because the corners between them tighten on the speaker's side.
import { cn } from '@/lib/class-names'

export type ChatBubbleSide = 'own' | 'peer'

export const CHAT_BUBBLE_RADIUS_CLASS = 'rounded-[18px] [corner-shape:superellipse(1.3)]'

/** Rows carry 2px of block padding each, so pulling a follower up by 2px leaves a 2px gap. */
export const CHAT_BUBBLE_FOLLOWER_MARGIN_CLASS = '-mt-0.5'

/** Human text keeps a comfortable measure in wide windows; the wrapper caps it at 88%. */
export const CHAT_BUBBLE_MEASURE_CLASS = 'max-w-[min(100%,34em)] text-pretty'

/** With files under the words it may run wider, so three short names share a line. */
export const CHAT_FILES_BUBBLE_MEASURE_CLASS = 'max-w-[min(100%,560px)] text-pretty'

/** Files reach further into the bubble's padding than its words do. */
export const CHAT_BUBBLE_FILES_INSET_CLASS = '-mx-1.5 mt-2 max-w-[calc(100%+12px)]'

export function chatBubbleShapeClass(
  side: ChatBubbleSide,
  { startsGroup, continuesGroup }: { startsGroup: boolean; continuesGroup: boolean }
): string {
  return cn(
    CHAT_BUBBLE_RADIUS_CLASS,
    !startsGroup && (side === 'own' ? 'rounded-tr-[6px]' : 'rounded-tl-[6px]'),
    continuesGroup && (side === 'own' ? 'rounded-br-[6px]' : 'rounded-bl-[6px]')
  )
}
