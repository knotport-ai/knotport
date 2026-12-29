import { User } from 'lucide-react'
import { useMemo, useRef, type ReactNode } from 'react'
import { AgentTypeIcon } from '@/components/agent/icons/agent-type-icon'
import { BotAvatarTile } from '@/components/bots/BotAvatar'
import { TomorrowAvatar } from '@/components/bots/TomorrowAvatar'
import type { BotChatIdentity } from '@/components/bots/use-bot-chat-identity'
import { PersonAvatar } from '@/components/people/PersonAvatar'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { typistOtherThanViewer } from '../../../../../../shared/agent-session/journal/agent-journal-typed-by'
import { stageBesideStreamedText } from '../../../../../../shared/agent-session/view/structured-agent-session-streamed-text-rows'
import { formatAgentTypeLabel } from '../../../../../../shared/agent-status/presentation/agent-type-label'
import type { AgentType } from '../../../../../../shared/agent-status/contracts/agent-status-types'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import type { NativeChatTranscriptSlot } from '../../conversation/slots/native-chat-transcript-slots'
import type { NativeChatJumpItem } from '../navigation/use-native-chat-history-jump'
import {
  AGENT_SENDER_KEY,
  nativeChatTimelineItems,
  nativeChatTimelineJumpItems,
  withUnloadedTimeline,
  YOU_SENDER_KEY,
  type NativeChatTimelineOutlineEntry
} from './native-chat-timeline-items'
import type { TimelineDrumRef } from './TimelineDrum'
import type { TimelineItem } from './timeline-item'
import { useTimelineFit } from './use-timeline-fit'

const NO_SLOTS: readonly NativeChatTranscriptSlot[] = []
const FACE_CLASS = 'size-4.5 text-3xs'

function senderFace(key: string, name: string, bot: BotChatIdentity | null, agent: AgentType) {
  if (key === YOU_SENDER_KEY) {
    return (
      <span className="flex size-4.5 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <User className="size-3" />
      </span>
    )
  }
  if (key !== AGENT_SENDER_KEY) {
    return (
      <PersonAvatar face={{ kind: 'generated', seed: key }} name={name} className={FACE_CLASS} />
    )
  }
  if (!bot) {
    return <AgentTypeIcon agentType={agent} size={16} />
  }
  return bot.dawnPuff ? (
    <TomorrowAvatar state="idle" className={FACE_CLASS} />
  ) : (
    <BotAvatarTile
      src={bot.src}
      fallbackSrc={bot.fallbackSrc}
      fallback={bot.fallback}
      className={FACE_CLASS}
    />
  )
}

export type NativeChatTimeline = {
  items: readonly TimelineItem[]
  avatars: ReadonlyMap<string, ReactNode>
  /** Wide enough for the drum, whether or not any message is known yet. */
  fits: boolean
  drumRef: React.RefObject<TimelineDrumRef | null>
  /** What jumps look their message up in, and hear their landing through. */
  jumps: { items: readonly NativeChatJumpItem[]; onActivate: (id: string) => void }
}

/** The timeline of an agent or bot chat. */
export function useNativeChatTimeline({
  scrollRef,
  shown,
  slots: drawnSlots,
  outline,
  bot,
  agent,
  botChat,
  awaitingInput
}: {
  scrollRef: React.RefObject<HTMLDivElement | null>
  /** A subagent's view has no timeline. */
  shown: boolean
  slots: readonly NativeChatTranscriptSlot[]
  /** User messages older than the loaded window; null when none are known. */
  outline: readonly NativeChatTimelineOutlineEntry[] | null
  bot: BotChatIdentity | null
  agent: AgentType
  botChat: boolean
  /** The newest turn waits on the reader. */
  awaitingInput: boolean
}): NativeChatTimeline {
  const t = useTranslate()
  const viewer = useAppStore((state) => state.knotportProfileAuthStatus?.cloud?.userId)
  const agentName = bot?.name ?? formatAgentTypeLabel(agent)
  const senders = useMemo(
    () => ({
      you: t('people.chat.you', 'You'),
      agent: agentName,
      other: ({ asker, typist }: NativeChatMessage) => {
        const typed = typistOtherThanViewer(typist, viewer)
        const name = asker?.name || typed?.name
        return name ? { key: `other:${asker?.userId ?? typed?.accountId ?? name}`, name } : null
      },
      imageOnly: t('conversations.attachmentPreview.photo', 'Photo'),
      empty: t('components.native-chat.timeline.message', 'Message')
    }),
    [agentName, t, viewer]
  )
  // Streaming words leave the drum alone: its items follow the rows as last saved.
  const saved = stageBesideStreamedText(shown ? drawnSlots : NO_SLOTS)
  const items = useMemo(
    () =>
      withUnloadedTimeline(
        shown ? outline : null,
        nativeChatTimelineItems(saved, senders, { botChat, awaitingInput }),
        senders
      ),
    [awaitingInput, botChat, outline, saved, senders, shown]
  )
  const avatars = useMemo(() => {
    const names = new Map(items.map((item) => [item.senderKey, item.senderName]))
    return new Map(
      [...names].map(([key, name]) => [key, senderFace(key, name, bot, agent)] as const)
    )
  }, [agent, bot, items])
  const drumRef = useRef<TimelineDrumRef | null>(null)
  const jumps = useMemo(
    () => ({
      items: nativeChatTimelineJumpItems(items, saved),
      onActivate: (id: string) => drumRef.current?.landed(id)
    }),
    [items, saved]
  )
  const fits = useTimelineFit(scrollRef) && shown
  return { items, avatars, fits, drumRef, jumps }
}
