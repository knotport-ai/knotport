// A chat's activity as one line: its state's dot, what it is doing, and small faces of whom with.
import { AgentTypeIcon } from '@/components/agent/icons/agent-type-icon'
import { ConnectorAvatar } from '@/components/ConnectorAvatar'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { cn } from '@/lib/class-names'
import {
  chatActivityCounterparts,
  chatActivityText,
  type ChatActivity,
  type ChatCounterpart
} from '../../../../shared/bots/bot-chat-activity'
import { BotAvatar, CarriedBotAvatar } from './BotAvatar'
import { AVATAR_MOSAIC_CELL_CLASS, AvatarMosaic } from './BotGroupMosaic'
import {
  BOT_SIDEBAR_ROW_GAP_CLASS,
  BOT_SIDEBAR_ROW_INSET_CLASS,
  BOT_SIDEBAR_STATUS_SLOT_CLASS
} from './bot-sidebar-row-layout'

const DOT: Record<ChatActivity['kind'], string> = {
  'waiting-on-you': 'bg-agent-question',
  working: 'bg-agent-working',
  handed: 'bg-status-success',
  talking: 'bg-callout-note',
  idle: 'bg-muted-foreground/50'
}

/** Faces at the line's end; its text names everyone. */
const FACES_SHOWN = 3

export function ChatActivityDot({
  kind,
  className
}: {
  kind: ChatActivity['kind']
  className?: string
}): React.JSX.Element {
  return (
    <span
      aria-hidden
      className={cn('block size-1.5 shrink-0 rounded-full', DOT[kind], className)}
    />
  )
}

/** A tile of a 2×2 counterparts' square is about 5px, so an initial shrinks to fit it; a pair's
 *  halves scale theirs with the square. */
const CELL_FACE = cn(AVATAR_MOSAIC_CELL_CLASS, 'text-[5px] leading-none')

/** A counterpart's small face: a worker's agent, a bot's picture, a person's initials. */
export function ChatCounterpartFace({
  counterpart,
  hostId,
  cell = false
}: {
  counterpart: ChatCounterpart
  /** The host the chat's bot is on, whose bots a bot counterpart is. */
  hostId: string
  /** One tile of an `AvatarMosaic`. */
  cell?: boolean
}): React.JSX.Element | null {
  if (counterpart.kind === 'worker') {
    if (!counterpart.agent) {
      return null
    }
    return <AgentTypeIcon agentType={counterpart.agent} size={12} className="shrink-0" />
  }
  if (counterpart.kind === 'person') {
    return (
      <ConnectorAvatar
        avatarUrl={null}
        name={counterpart.name}
        className={cell ? CELL_FACE : 'size-3.5'}
      />
    )
  }
  return (
    <BotCounterpartFace
      botId={counterpart.botId}
      name={counterpart.name}
      hostId={hostId}
      cell={cell}
    />
  )
}

/** Counterparts' faces at a line's end: one face alone, several stitched into one square of one
 *  face's size, as a group's picture is. */
export function ChatCounterpartFaces({
  counterparts,
  hostId
}: {
  counterparts: readonly ChatCounterpart[]
  hostId: string
}): React.JSX.Element | null {
  const [only] = counterparts
  if (counterparts.length < 2) {
    return only ? <ChatCounterpartFace counterpart={only} hostId={hostId} /> : null
  }
  return (
    <AvatarMosaic
      className="size-3.5 p-px"
      tiles={counterparts.map((counterpart) => ({
        key: counterpartKey(counterpart),
        face: <ChatCounterpartFace counterpart={counterpart} hostId={hostId} cell />
      }))}
    />
  )
}

const BOT_FACE = 'size-3.5 shrink-0 text-3xs'

/** A bot on the chat's host draws its own picture; one elsewhere (a paired member) its initial. */
function BotCounterpartFace({
  botId,
  name,
  hostId,
  cell
}: {
  botId: string
  name: string
  hostId: string
  cell: boolean
}): React.JSX.Element {
  const bot = useBots().find((entry) => entry.id === botId && entry.hostId === hostId)
  const className = cell ? CELL_FACE : BOT_FACE
  return bot ? (
    <BotAvatar bot={bot} cell={cell} className={className} />
  ) : (
    <CarriedBotAvatar name={name} className={className} />
  )
}

export function BotChatActivityLine({
  activity,
  hostId,
  chatChild = false,
  className
}: {
  activity: ChatActivity
  hostId: string
  chatChild?: boolean
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  // Workers get no face: their agent logo only named the model.
  const faces = chatActivityCounterparts(activity)
    .filter((counterpart) => counterpart.kind !== 'worker')
    .slice(0, FACES_SHOWN)
  const dot = <ChatActivityDot kind={activity.kind} />
  return (
    <span
      className={cn(
        'flex min-w-0 items-center text-2xs text-muted-foreground',
        BOT_SIDEBAR_ROW_GAP_CLASS,
        chatChild && BOT_SIDEBAR_ROW_INSET_CLASS,
        className
      )}
    >
      {chatChild ? <span className={BOT_SIDEBAR_STATUS_SLOT_CLASS}>{dot}</span> : dot}
      <span className="min-w-0 truncate">{chatActivityText(t, activity)}</span>
      {faces.length > 0 ? (
        <span aria-hidden className="flex shrink-0 items-center">
          <ChatCounterpartFaces counterparts={faces} hostId={hostId} />
        </span>
      ) : null}
    </span>
  )
}

export function counterpartKey(counterpart: ChatCounterpart): string {
  const id =
    counterpart.kind === 'worker'
      ? counterpart.key
      : counterpart.kind === 'bot'
        ? counterpart.botId
        : counterpart.accountId
  return `${counterpart.kind}\u0000${id}`
}
