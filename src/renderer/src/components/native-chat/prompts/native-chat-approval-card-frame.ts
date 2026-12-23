import { useContext } from 'react'
import {
  NATIVE_CHAT_DOCK_COLUMN,
  NATIVE_CHAT_DOCK_GUTTER
} from '../pane/dock/native-chat-dock-column'
import { cn } from '@/lib/class-names'
import { NativeChatInSubagentSheet } from '../subagents/native-chat-subagent-sheet-context'
import './native-chat-approval-card.css'

/** The consent surface: host-owned tint and shadow, no outline (native-chat-approval-card.css).
 *  The shadow is a utility, so it composes with the card's focus ring. */
export const APPROVAL_SURFACE =
  'native-chat-approval-surface native-chat-approval-ink shadow-[0_1px_1px_rgb(0_0_0/0.03),0_10px_24px_-14px_rgb(0_0_0/0.16)] dark:shadow-none'

/** The approval card's wrapper classes for where it sits: the chat's own slot, a stacked card,
 *  joined inside the worker dock, which draws the frame and scrolls, or a subagent sheet's prompt
 *  slot, whose own gutter already matches its rows. */
export function approvalCardFrameClasses({
  stacked,
  joined,
  inSheet = false
}: {
  stacked: boolean
  joined: boolean
  inSheet?: boolean
}): { outer: string; gutter: string; column: string; card: string } {
  const fill = !stacked && 'h-full min-h-0 max-h-full'
  return {
    outer: joined ? '' : stacked ? 'bg-chat-pane' : 'min-h-0 shrink overflow-hidden bg-chat-pane',
    gutter: cn(
      'flex w-full',
      !joined && (inSheet ? 'px-[5px] pt-2' : cn(NATIVE_CHAT_DOCK_GUTTER, 'pt-2 pb-1')),
      fill
    ),
    column: cn('flex w-full', !joined && NATIVE_CHAT_DOCK_COLUMN, fill),
    card: cn(
      'flex min-h-0 w-full flex-1 flex-col overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
      joined
        ? 'native-chat-approval-ink gap-2 px-4 py-3 focus-visible:ring-inset'
        : cn(APPROVAL_SURFACE, 'gap-2 p-2.5')
    )
  }
}

/** The approval card's frame where it renders, inside a subagent sheet or not. */
export function useApprovalCardFrameClasses(
  place: Omit<Parameters<typeof approvalCardFrameClasses>[0], 'inSheet'>
): ReturnType<typeof approvalCardFrameClasses> {
  return approvalCardFrameClasses({ ...place, inSheet: useContext(NativeChatInSubagentSheet) })
}
