import { useMemo } from 'react'
import { Bot, ListTodo, Zap } from 'lucide-react'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { useNativeChatVisualOwner } from '../../media/visuals/native-chat-visual-owner'
import { useNativeChatWorkers } from '../../native-chat-workers-context'
import { useAgentMessageSenderViews } from '../agent-senders/native-chat-agent-message-sender-view'
import { NativeChatAgentMessageMark } from './NativeChatAgentMessageCard'
import { NativeChatIconStack } from './NativeChatIconStack'
import {
  nativeChatStripMarkCandidates,
  nativeChatStripMarks,
  type NativeChatStripMarkCandidate
} from './native-chat-update-strip-marks'

const OWN_MARKS = { item: ListTodo, automation: Zap, knotport: Bot } as const

function StripMark({ mark }: { mark: NativeChatStripMarkCandidate }): React.JSX.Element | null {
  const { kind, message } = mark
  if (kind === 'sender') {
    return message.from ? (
      <NativeChatAgentMessageMark message={message} from={message.from} />
    ) : null
  }
  const Mark = OWN_MARKS[kind]
  return <Mark aria-hidden className="size-3.5 text-chat-foreground-faint" />
}

/** What a strip's newest updates came from, up to three marks: the newest sits on top, by the count. */
export function NativeChatUpdateStripMarks({
  updates
}: {
  /** Oldest first. */
  updates: readonly NativeChatMessage[]
}): React.JSX.Element {
  const workers = useNativeChatWorkers()
  const owner = useNativeChatVisualOwner()
  const worktreeId = owner?.worktreeId ?? null
  const candidates = useMemo(
    () => nativeChatStripMarkCandidates(updates, workers),
    [updates, workers]
  )
  const lookups = useMemo(
    () => candidates.map(({ unknownSender }) => ({ sender: unknownSender, worktreeId })),
    [candidates, worktreeId]
  )
  const views = useAgentMessageSenderViews(lookups, owner?.target)
  return (
    // The glyphs, not their round slots, keep the edges a single row's mark has.
    <NativeChatIconStack className="-mx-0.5" testId="native-chat-update-strip-marks">
      {nativeChatStripMarks(candidates, (index) => views[index]?.agentType).map((mark) => (
        <StripMark key={mark.key} mark={mark} />
      ))}
    </NativeChatIconStack>
  )
}
