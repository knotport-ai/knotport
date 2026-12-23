// Motion inside a row that stays or returns: its sender's name and avatar, and its own entrance.
import {
  REDUCED_FADE,
  REDUCED_HOLD,
  RESTORE_ENTRANCE,
  SENDER_FADE_IN,
  type GlideSpec
} from './transcript-exit-timing'
import { glideFrom } from './transcript-glide'
import {
  bubbleOf,
  messageRowOf,
  partsBeside,
  senderAvatarOf,
  senderMarkOf,
  senderNameOf,
  type SenderMark
} from './transcript-rows'

export type SenderMoves = {
  /** Rows whose name and avatar now belong to another row. */
  handedOver: ReadonlySet<HTMLElement>
  /** Rows that took them over. */
  received: ReadonlySet<HTMLElement>
  /** Every row that shows a name or avatar after the change. */
  shownNow: ReadonlySet<HTMLElement>
  play: () => void
}

/** A run's name and avatar travel to the row that now starts the run instead of blinking. */
export function planSenderMoves({
  before,
  presentBefore,
  returned,
  offsets,
  glide,
  reduced
}: {
  before: readonly SenderMark[]
  presentBefore: ReadonlySet<HTMLElement | null>
  returned: ReadonlySet<string>
  offsets: ReadonlyMap<HTMLElement, { distance: number }>
  glide: GlideSpec
  reduced: boolean
}): SenderMoves {
  const handedOver = new Set<HTMLElement>()
  const received = new Set<HTMLElement>()
  const moves: (() => void)[] = []
  const shownBefore = new Set(before.map(({ row }) => row))
  const marks = [...offsets].flatMap(([item, { distance }]) => {
    const row = messageRowOf(item)
    const mark = row && senderMarkOf(row)
    return mark ? [{ mark, distance }] : []
  })
  const shownNow = new Set(marks.map(({ mark }) => mark.row))
  for (const { mark, distance } of marks) {
    const { row } = mark
    const isReturning = returned.has(row.dataset.nativeChatMessageId ?? '')
    if (shownBefore.has(row) || !(isReturning || presentBefore.has(row))) {
      continue
    }
    const name = senderNameOf(row)
    const avatar = senderAvatarOf(row)
    const source = before.find(
      (candidate) =>
        candidate.sender === mark.sender &&
        !shownNow.has(candidate.row) &&
        !handedOver.has(candidate.row)
    )
    if (source && !reduced) {
      handedOver.add(source.row)
      received.add(row)
      const travel = (part: HTMLElement | null, from: number | null, to: number | null): void => {
        if (part && from !== null && to !== null) {
          // The row carries its name along, so only the rest of the way is left to cover.
          glideFrom(part, from - to - distance, glide)
        }
      }
      moves.push(() => {
        travel(name, source.nameTop, mark.nameTop)
        travel(avatar, source.avatarTop, mark.avatarTop)
      })
    } else if (!isReturning) {
      const spec = reduced ? REDUCED_HOLD : SENDER_FADE_IN
      moves.push(() => {
        for (const part of [name, avatar]) {
          part?.animate?.([{ opacity: 0, offset: 0 }], { ...spec, fill: 'backwards' })
        }
      })
    }
  }
  return {
    handedOver,
    received,
    shownNow,
    play: () => {
      for (const move of moves) {
        move()
      }
    }
  }
}

/** A message the server kept comes back in place while its neighbors make room. */
export function enterRow(
  row: HTMLElement | null,
  received: ReadonlySet<HTMLElement>,
  reduced: boolean
): void {
  if (!row || typeof row.animate !== 'function') {
    return
  }
  const bubble = bubbleOf(row)
  const spec = reduced ? REDUCED_FADE : RESTORE_ENTRANCE
  const options: KeyframeAnimationOptions = { ...spec, fill: 'backwards' }
  const travelling = received.has(row) ? [senderNameOf(row), senderAvatarOf(row)] : []
  for (const part of bubble ? partsBeside(row, bubble) : [row]) {
    // Hover actions keep the opacity that hides them.
    if (!travelling.includes(part) && !part.matches('[data-message-hover-actions]')) {
      part.animate([{ opacity: 0, offset: 0 }], options)
    }
  }
  bubble?.animate(
    reduced
      ? [{ opacity: 0 }, { opacity: 1 }]
      : [
          { opacity: 0, scale: '0.96' },
          { opacity: 1, scale: '1' }
        ],
    options
  )
}
