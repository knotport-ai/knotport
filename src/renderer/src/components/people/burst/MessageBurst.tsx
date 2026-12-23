// Consecutive short messages from one person: separate bubbles, or one bubble once there are three.
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { usePrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { MessageView } from '../../../../../shared/conversations/chat-view'
import { CHAT_BUBBLE_FOLLOWER_MARGIN_CLASS } from '../chat-bubble-shape'
import type { MentionLabelHint } from '../message-mention-segments'
import { useMessageEdit } from '../message-edit'
import type { ContactView } from '../people-view-model'
import { BurstMergedRow } from './BurstMergedRow'
import type { Box } from './burst-geometry'
import { BADGE_SPRING, BurstSpring } from './burst-spring'
import { BurstStage } from './burst-stage'
import { useBurstFold } from './use-burst-fold'

/** More than this at once is a catch-up load, which should not play as if it were being typed. */
const MAX_LIVE_ARRIVALS = 3
const LIVE_WINDOW_MS = 30_000
const BADGE_SIZE_PX = 20
const BADGE_GAP_PX = 10
/** Clicks on these do their own work; everywhere else on a bubble opens or closes the burst. */
const OWN_ACTION = 'a, button, input, [role="button"], [data-message-hover-actions]'

type Shown = { ids: readonly string[]; folded: boolean | null }

/** How many messages were just added at the end, or 0 when this is anything but a live arrival. */
export function liveArrivals(
  before: readonly string[],
  parts: readonly MessageView[],
  nowMs: number
): number {
  const added = parts.length - before.length
  const live =
    added > 0 &&
    added <= MAX_LIVE_ARRIVALS &&
    before.every((id, index) => parts[index]?.clientId === id) &&
    nowMs - Date.parse(parts.at(-1)!.createdAt) < LIVE_WINDOW_MS
  return live ? added : 0
}

export function MessageBurst({
  parts,
  isOwn,
  showHeader,
  continuesGroup,
  person,
  mentionHints,
  latestMessageKey,
  highlightedMessageId,
  selectionMode,
  keepOpen = false,
  renderRow
}: {
  parts: readonly MessageView[]
  isOwn: boolean
  showHeader: boolean
  /** The next message's bubble stacks under the last of these. */
  continuesGroup: boolean
  person: Pick<ContactView, 'name' | 'face'>
  mentionHints: readonly MentionLabelHint[]
  latestMessageKey: string | null
  highlightedMessageId: string | null
  selectionMode: boolean
  /** Something hangs below one of the bubbles, such as its discussion. */
  keepOpen?: boolean
  renderRow: (message: MessageView, index: number) => React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const reducedMotion = usePrefersReducedMotion()
  const editing = useMessageEdit()?.target?.clientId
  const has = (id: string | null | undefined): boolean =>
    Boolean(id) && parts.some((part) => part.clientId === id)
  const { foldable, folded, setFolded } = useBurstFold(parts, {
    keepOpen: keepOpen || selectionMode,
    opened: has(highlightedMessageId) || has(editing)
  })
  // While one layout turns into the other both are mounted, and `resting` is null.
  const [resting, setResting] = useState<boolean | null>(folded)
  if (resting !== null && resting !== folded) {
    setResting(null)
  }

  const rootRef = useRef<HTMLDivElement>(null)
  const badgeRef = useRef<HTMLButtonElement>(null)
  const stageRef = useRef<BurstStage | null>(null)
  const shown = useRef<Shown>({ ids: parts.map((part) => part.clientId), folded })
  const side = isOwn ? 'own' : 'peer'

  const placeBadge = useCallback(
    (bubble: Box) => {
      const x =
        side === 'own'
          ? bubble.x - BADGE_GAP_PX - BADGE_SIZE_PX
          : bubble.x + bubble.w + BADGE_GAP_PX
      const y = bubble.y + (bubble.h - BADGE_SIZE_PX) / 2
      if (badgeRef.current) {
        badgeRef.current.style.translate = `${x}px ${y}px`
      }
    },
    [side]
  )

  useLayoutEffect(() => {
    const root = rootRef.current!
    const stage = new BurstStage(root, side, placeBadge)
    stageRef.current = stage
    const place = (): void => {
      if (badgeRef.current) {
        stage.rest()
      }
    }
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place)
    observer?.observe(root)
    return () => {
      observer?.disconnect()
      stage.clear()
    }
  }, [placeBadge, side])

  const ids = parts.map((part) => part.clientId)
  const idsKey = ids.join(' ')
  useLayoutEffect(() => {
    const stage = stageRef.current!
    const before = shown.current
    const changed = before.ids.join(' ') !== idsKey
    shown.current = { ids, folded: resting }
    const still = document.visibilityState === 'hidden'
    if (resting === null) {
      const done = (): void => setResting(folded)
      if (still || (changed && before.folded === null)) {
        done()
      } else if (reducedMotion) {
        stage.crossfade(folded, done)
      } else {
        stage.fold(folded, done)
      }
      return
    }
    const added =
      changed && !still && !reducedMotion ? liveArrivals(before.ids, parts, Date.now()) : 0
    if (before.folded === null || (changed && added === 0)) {
      stage.clear()
    }
    if (added > 0) {
      if (resting) {
        stage.grow(added)
      } else {
        stage.arrive(added)
      }
    }
    if (badgeRef.current) {
      stage.rest()
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- runs for a new layout or new messages, not for a receipt.
  }, [folded, idsKey, resting, selectionMode])

  const showBadge = foldable && !selectionMode
  useBadgePop(badgeRef, showBadge ? parts.length : 0, reducedMotion)

  const onClick = (event: React.MouseEvent): void => {
    const { target } = event
    if (
      !(target instanceof Element) ||
      !foldable ||
      selectionMode ||
      !target.closest('[data-chat-bubble]') ||
      target.closest(OWN_ACTION) ||
      !(window.getSelection()?.isCollapsed ?? true)
    ) {
      return
    }
    setFolded(!folded)
  }

  return (
    <div
      ref={rootRef}
      data-message-burst={parts.length}
      data-burst-folded={foldable ? folded : undefined}
      className={cn('relative', showHeader ? 'mt-4 first:mt-0' : CHAT_BUBBLE_FOLLOWER_MARGIN_CLASS)}
      onClick={onClick}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && foldable && !folded && !event.defaultPrevented) {
          event.preventDefault()
          event.stopPropagation()
          setFolded(true)
          badgeRef.current?.focus()
        }
      }}
    >
      {resting === true ? null : parts.map((part, index) => renderRow(part, index))}
      {resting === false ? null : (
        <BurstMergedRow
          parts={parts}
          isOwn={isOwn}
          showHeader={showHeader}
          continuesGroup={continuesGroup}
          person={person}
          mentionHints={mentionHints}
          latest={parts.at(-1)!.clientId === latestMessageKey}
          lifted={resting === null}
        />
      )}
      {showBadge ? (
        <button
          ref={badgeRef}
          type="button"
          data-burst-badge=""
          data-native-chat-find-skip=""
          aria-expanded={!folded}
          aria-label={
            folded
              ? t('people.chat.showBurst', 'Show {{count}} messages', { count: parts.length })
              : t('people.chat.foldBurst', 'Fold {{count}} messages', { count: parts.length })
          }
          onClick={(event) => {
            event.stopPropagation()
            setFolded(!folded)
          }}
          className="absolute top-0 left-0 z-10 flex size-5 items-center justify-center rounded-full bg-muted text-2xs font-medium text-muted-foreground tabular-nums transition-colors hover:text-foreground"
        >
          {parts.length}
        </button>
      ) : null}
    </div>
  )
}

/** The badge pops when it appears and when its number grows. It takes no room, so nothing moves. */
function useBadgePop(
  badgeRef: React.RefObject<HTMLButtonElement | null>,
  count: number,
  reducedMotion: boolean
): void {
  const last = useRef(count)
  useLayoutEffect(() => {
    const badge = badgeRef.current
    const before = last.current
    last.current = count
    if (!badge || reducedMotion || count <= before || typeof badge.animate !== 'function') {
      return
    }
    const spring = new BurstSpring(before === 0 ? 0 : 0.8, 0.01, BADGE_SPRING)
    spring.to(1)
    const frames: Keyframe[] = [{ scale: spring.value }]
    while (!spring.settled) {
      spring.step(1 / 60)
      frames.push({ scale: Math.max(0, spring.value) })
    }
    badge.animate(frames, { duration: (frames.length - 1) * (1000 / 60) })
  }, [badgeRef, count, reducedMotion])
}
