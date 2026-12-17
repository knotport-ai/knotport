// One row of an item's Activity, for every kind (comments, answers, status moves, worker reports): a card
// whose header is a 20 px avatar, the author's name (or an event's sentence, which starts with it) and
// the time, and whose body starts flush at the card's padding, in the avatar's column.
import { createContext, forwardRef, useContext, useEffect, useMemo } from 'react'
import { UserRound } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotItemActor } from '../../../../../shared/bots/bot-items'
import { botInitial } from '../../../../../shared/bots/bot-avatar-fallback'
import { resolveAccountAvatarSrc } from '@/components/knotport-profiles/AccountAvatar'
import { NativeChatMessageTimestamp } from '../../native-chat/messages/rows/NativeChatMessageTimestamp'
import { BotAvatar, BotAvatarTile } from '../BotAvatar'

const AVATAR = 'size-5 text-2xs'

type OwnFaces = {
  botFace: React.ReactNode
  ownerFace: React.ReactNode
}

// Resolved once per timeline so each row doesn't subscribe again.
const OwnFacesContext = createContext<OwnFaces | null>(null)

function useSignedInOwnerAvatar(): { src: string | null; fallbackSrc: string | undefined } {
  const authStatus = useAppStore((s) => s.knotportProfileAuthStatus)
  const savedAccounts = useAppStore((s) => s.savedKnotportAccounts)
  const isConnectedOrLapsed =
    authStatus?.state === 'connected' || authStatus?.state === 'reconnect-required'
  const cloud = isConnectedOrLapsed ? authStatus?.cloud : undefined
  const activeSaved = useMemo(
    () => (cloud ? (savedAccounts.find((entry) => entry.userId === cloud.userId) ?? null) : null),
    [savedAccounts, cloud]
  )
  useEffect(() => {
    if (
      authStatus?.state === 'connected' &&
      savedAccounts.length === 0 &&
      typeof window !== 'undefined' &&
      typeof window.api?.knotportProfiles?.listSavedAccounts === 'function'
    ) {
      void useAppStore.getState().fetchSavedKnotportAccounts()
    }
  }, [authStatus?.state, savedAccounts.length])
  return useMemo(() => {
    if (!cloud) {
      return { src: null, fallbackSrc: undefined }
    }
    const src = resolveAccountAvatarSrc(activeSaved?.avatar, cloud.userId)
    const fallbackSrc =
      activeSaved?.avatar?.source === 'uploaded'
        ? (resolveAccountAvatarSrc(undefined, cloud.userId) ?? undefined)
        : undefined
    return { src, fallbackSrc }
  }, [activeSaved?.avatar, cloud])
}

/** The signed-in user's real account avatar (uploaded photo or deterministic glass face), falling back to the generic placeholder when signed out. */
export function BotItemOwnerAvatar({
  className = AVATAR,
  iconClassName = 'size-3'
}: {
  className?: string
  iconClassName?: string
}): React.JSX.Element {
  const { src, fallbackSrc } = useSignedInOwnerAvatar()
  return (
    <BotAvatarTile
      src={src}
      fallbackSrc={fallbackSrc}
      fallback={<UserRound className={iconClassName} aria-hidden />}
      className={cn(className, !src && 'text-muted-foreground')}
    />
  )
}

type BotItemOwnerPerson = Extract<BotItemActor, { kind: 'owner' }>['person']

export function isViewerOwnerActor(
  bot: Pick<Bot, 'shareViewer'>,
  actor: Pick<BotItemActor, 'kind'> & { person?: BotItemOwnerPerson }
): boolean {
  if (actor.kind !== 'owner') {
    return false
  }
  if (actor.person) {
    return actor.person.accountId === bot.shareViewer?.accountId
  }
  return !bot.shareViewer
}

export function BotItemOwnFaceProvider({
  bot,
  children
}: {
  bot: Bot
  children: React.ReactNode
}): React.JSX.Element {
  const owner = useSignedInOwnerAvatar()
  const faces = useMemo<OwnFaces>(
    () => ({
      botFace: <BotAvatar bot={bot} className={AVATAR} />,
      ownerFace: (
        <BotAvatarTile
          src={owner.src}
          fallbackSrc={owner.fallbackSrc}
          fallback={<UserRound className="size-3" aria-hidden />}
          className={cn(AVATAR, !owner.src && 'text-muted-foreground')}
        />
      )
    }),
    [bot, owner.src, owner.fallbackSrc]
  )
  return <OwnFacesContext.Provider value={faces}>{children}</OwnFacesContext.Provider>
}

// The viewing host's visible bots only. IDs from a different host never resolve here.
export const BotItemDirectory = createContext<ReadonlyMap<string, Bot>>(new Map())

export function BotItemActorAvatar({
  bot,
  actor,
  name
}: {
  bot: Bot
  actor: Pick<BotItemActor, 'kind'> & { botId?: string; person?: BotItemOwnerPerson }
  name: string
}): React.JSX.Element {
  const faces = useContext(OwnFacesContext)
  const directory = useContext(BotItemDirectory)
  if (actor.kind === 'bot' && actor.botId === bot.id) {
    return <>{faces?.botFace ?? <BotAvatar bot={bot} className={AVATAR} />}</>
  }
  const peer = actor.kind === 'bot' && actor.botId && directory.get(actor.botId)
  if (peer) {
    return <BotAvatar bot={peer} className={AVATAR} />
  }
  if (isViewerOwnerActor(bot, actor)) {
    return <>{faces?.ownerFace ?? <BotItemOwnerAvatar />}</>
  }
  if (actor.kind === 'owner' && actor.person?.accountId) {
    return (
      <BotAvatarTile
        src={resolveAccountAvatarSrc(undefined, actor.person.accountId)}
        fallback={botInitial(name)}
        className={AVATAR}
      />
    )
  }
  return (
    <BotAvatarTile
      src={null}
      fallback={
        actor.kind === 'owner' ? <UserRound className="size-3" aria-hidden /> : botInitial(name)
      }
      className={cn(AVATAR, actor.kind === 'owner' && 'text-muted-foreground')}
    />
  )
}

export type BotItemActivityCardTone = 'bot' | 'owner' | 'needs-you' | 'owner-action'

type CardProps = {
  /** The 20 px slot: an actor's avatar, or a tile for a row no one is known to have written. */
  avatar: React.ReactNode
  name: string
  /** An event's whole sentence, its actor first, in place of the name: translations are written around it. */
  heading?: React.ReactNode
  at: number
  /** Beside the name, e.g. a Needs you tag. */
  tag?: React.ReactNode
  /** Visual role of the card: elevated bot card, distinct owner reply bubble, or active Needs you ask. */
  tone?: BotItemActivityCardTone
  children?: React.ReactNode
} & Omit<React.HTMLAttributes<HTMLDivElement>, 'children'>

const CARD_TONE_CLASSES: Record<BotItemActivityCardTone, string> = {
  bot: 'bg-background shadow-[0_1px_2px_rgba(15,23,42,0.06)] dark:bg-muted/65 dark:shadow-[0_1px_3px_rgba(0,0,0,0.35)]',
  owner:
    'bg-bot-item-owner-surface shadow-[0_1px_2px_rgba(15,23,42,0.05)] dark:shadow-[0_1px_3px_rgba(0,0,0,0.3)]',
  'needs-you':
    'relative overflow-hidden bg-background shadow-[0_1px_2px_rgba(15,23,42,0.06)] before:pointer-events-none before:absolute before:inset-y-3 before:left-0 before:w-[3px] before:rounded-r-full before:bg-agent-question/50 dark:bg-muted/65 dark:shadow-[0_1px_3px_rgba(0,0,0,0.35)]',
  'owner-action': 'bg-status-warning-background'
}

export const BotItemActivityCard = forwardRef<HTMLDivElement, CardProps>(
  function BotItemActivityCard(
    { avatar, name, heading, at, tag, tone = 'bot', children, className, ...surface },
    ref
  ) {
    return (
      // Opaque under the surface's tint so the Activity rail never shows through.
      <div className="relative my-1.5 rounded-xl bg-[var(--bot-item-surface,var(--sidebar))]">
        <div
          ref={ref}
          {...surface}
          data-item-activity-card=""
          data-item-activity-tone={tone}
          className={cn(
            'rounded-xl border-0 px-3 py-2.5 outline-none transition-colors',
            tone === 'owner-action'
              ? 'focus-visible:ring-2 focus-visible:ring-ring/50'
              : 'focus:ring-2 focus:ring-ring/50',
            CARD_TONE_CLASSES[tone],
            className
          )}
        >
          {/* A narrow card moves the time under the name rather than cut the name short. */}
          <div
            className={cn(
              'flex min-w-0 flex-wrap gap-x-2 gap-y-0.5 text-xs text-muted-foreground',
              heading ? 'items-start' : 'items-center',
              children && 'mb-1'
            )}
          >
            <div
              className={cn(
                'flex min-w-0 gap-2',
                heading
                  ? 'flex-1 basis-0 items-start @max-[320px]/item-activity:basis-auto'
                  : 'flex-auto items-center'
              )}
            >
              {avatar}
              {heading ? (
                // Any long word (a path, a URL, a linked ref) wraps, so the page never scrolls sideways.
                <div className="min-w-0 flex-1 text-[12.5px] leading-[18px] [overflow-wrap:anywhere]">
                  {heading}
                </div>
              ) : (
                <div className="flex min-w-0 items-center gap-1.5">
                  <b
                    title={name}
                    className="min-w-0 truncate text-[12.5px] leading-[18px] font-medium text-foreground"
                  >
                    {name}
                  </b>
                  {tag}
                </div>
              )}
            </div>
            <NativeChatMessageTimestamp
              timestamp={at}
              className="ml-auto shrink-0 text-2xs leading-[18px] text-muted-foreground"
            />
          </div>
          {children}
        </div>
      </div>
    )
  }
)
