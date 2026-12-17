import type { ComponentProps } from 'react'
import type { structuredAgentSessionReadFailureNotice } from '@/components/native-chat/messages/notices/structured-agent-session-read-failure-notice'
import { NativeChatEmptyPane } from './NativeChatEmptyPane'
import { NativeChatEmptyState } from './NativeChatEmptyState'
import { NativeChatLoadingCue } from './NativeChatLoadingCue'

/** What the transcript shows before there is a conversation to list (history loading, unreadable,
 *  or empty). */
export function NativeChatHistoryPlaceholder({
  kind,
  readFailure,
  cue,
  pane
}: {
  kind: 'loading' | 'error' | 'empty'
  readFailure: ReturnType<typeof structuredAgentSessionReadFailureNotice> | null
  /** Whether the loading cue shows (not while history is still unread). */
  cue: boolean
  pane: ComponentProps<typeof NativeChatEmptyPane>
}) {
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {kind === 'loading' || (kind === 'error' && !readFailure) ? (
        cue && <NativeChatLoadingCue />
      ) : kind === 'error' ? (
        <NativeChatEmptyState
          kind="error"
          retrying={!readFailure?.final}
          {...(readFailure?.named ? { headline: readFailure.text } : {})}
        />
      ) : (
        <NativeChatEmptyPane {...pane} />
      )}
    </div>
  )
}
