// Animates messages leaving and returning to a transcript. The data and layout change at once; this
// only draws the difference. `capture` runs before React touches the document and `play` after the
// scroll position has settled, so rows glide from exactly where they were.
import { readPrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'
import { sampleBubble, type Box } from './bubble-vapor'
import { allIn, renewedItems, transcriptChange, type TranscriptChange } from './transcript-change'
import {
  EXIT_GLIDE,
  PLAIN_FADE,
  REDUCED_FADE,
  REDUCED_HOLD,
  RESTORE_GLIDE,
  VAPOR_MAX_ACTIVE,
  VAPOR_MAX_BATCH,
  type GlideSpec
} from './transcript-exit-timing'
import { enterRow, planSenderMoves, type SenderMoves } from './transcript-row-motion'
import { TranscriptGhosts, type Ghost, type GhostVapor } from './transcript-ghosts'
import { glideFrom } from './transcript-glide'
import { measureOffsets, rideOf, type ItemBefore, type RowOffset } from './transcript-offsets'
import {
  boxOf,
  bubbleOf,
  burstBadgeBeside,
  dateLabelOf,
  intersect,
  isBurstMoving,
  isOwnRow,
  messageIdsOf,
  messageRowOf,
  pathWithin,
  senderMarkOf,
  transcriptColumn,
  transcriptItems,
  visualOf,
  type SenderMark
} from './transcript-rows'

/** Rows this far outside the viewport still glide. */
const NEARBY_PX = 400
/** Rows mounted by one measurement can need another. */
const MAX_MEASURE_PASSES = 3

type Snapshot = TranscriptChange & {
  scroller: HTMLElement
  ghosts: TranscriptGhosts
  items: readonly ItemBefore[]
  senders: readonly SenderMark[]
  vapors: ReadonlyMap<HTMLElement, GhostVapor>
  ghostTops: ReadonlyMap<Ghost, number>
  viewport: Box
}

function vaporOf(visual: HTMLElement, viewport: Box, share: number): GhostVapor | null {
  const bubble = bubbleOf(visual)
  const visible = bubble && intersect(boxOf(bubble), viewport)
  const sample = visible && sampleBubble(bubble, visible)
  if (!sample) {
    return null
  }
  const row = boxOf(visual)
  return {
    bubblePath: pathWithin(visual, bubble),
    box: { ...visible, left: visible.left - row.left, top: visible.top - row.top },
    sample,
    mine: isOwnRow(visual),
    share
  }
}

/** Points what was captured at the elements that show it now. Ghosts still draw the old ones. */
function withRenewedItems(snapshot: Snapshot, itemsNow: readonly HTMLElement[]): Snapshot {
  const renewed = renewedItems(snapshot.items, itemsNow)
  if (renewed.size === 0) {
    return snapshot
  }
  const rows = new Map(
    snapshot.items.flatMap(({ item, row }) => {
      const now = renewed.get(item)
      const rowNow = now && messageRowOf(now)
      return row && rowNow ? [[row, rowNow] as const] : []
    })
  )
  for (const ghost of snapshot.ghosts.active) {
    ghost.below = ghost.below.map((item) => renewed.get(item) ?? item)
  }
  return {
    ...snapshot,
    items: snapshot.items.map((entry) => ({
      ...entry,
      item: renewed.get(entry.item) ?? entry.item
    })),
    senders: snapshot.senders.map((mark) => ({ ...mark, row: rows.get(mark.row) ?? mark.row }))
  }
}

export class TranscriptExitMotion {
  private snapshot: Snapshot | null = null
  private ghosts: { column: HTMLElement; ghosts: TranscriptGhosts } | null = null
  private passes = 0
  /** Messages seen leaving, so one that comes back is told apart from a new one. */
  private readonly left = new Set<string>()

  constructor(private readonly scroller: () => HTMLElement | null) {}

  /** Reads the transcript before a commit that removes or restores messages. */
  capture(previousIds: readonly string[], nextIds: readonly string[]): void {
    if (this.snapshot && previousIds === nextIds) {
      // The same change, laid out again with measured rows. Nothing has painted in between.
      return
    }
    this.snapshot = null
    if (previousIds === nextIds) {
      return
    }
    const scroller = this.scroller()
    const column = transcriptColumn(scroller)
    if (!scroller || !column || document.hidden) {
      return
    }
    const change = transcriptChange(previousIds, nextIds, this.left)
    if (!change) {
      return
    }
    if (this.ghosts?.column !== column) {
      this.ghosts?.ghosts.clear()
      this.ghosts = { column, ghosts: new TranscriptGhosts(column) }
    }
    const { ghosts } = this.ghosts
    const viewport = boxOf(scroller)
    const items = transcriptItems(column).map((item) => {
      const visual = visualOf(item)
      const rect = boxOf(visual)
      return {
        item,
        row: messageRowOf(item),
        ids: messageIdsOf(item),
        visual,
        rect,
        bottom: rect.top + rect.height
      }
    })
    const inView = items.filter(({ rect }) => intersect(rect, viewport) !== null)
    const leaving = inView.filter(({ ids }) => allIn(ids, change.removed))
    for (const id of inView.flatMap(({ ids }) => ids)) {
      if (change.removed.has(id)) {
        this.left.add(id)
      }
    }
    const dissolves =
      change.removed.size <= VAPOR_MAX_BATCH &&
      ghosts.vaporCount < VAPOR_MAX_ACTIVE &&
      !readPrefersReducedMotion()
    const vapors = new Map<HTMLElement, GhostVapor>()
    for (const { visual } of dissolves ? leaving : []) {
      const vapor = vaporOf(visual, viewport, 1 / leaving.length)
      if (vapor) {
        vapors.set(visual, vapor)
      }
    }
    this.snapshot = {
      ...change,
      scroller,
      ghosts,
      items,
      senders: items.flatMap(({ row }) => (row && senderMarkOf(row)) ?? []),
      vapors,
      ghostTops: new Map(
        [...ghosts.active].map((ghost) => [ghost, ghost.host.getBoundingClientRect().top])
      ),
      viewport
    }
  }

  /** Plays once a virtual list has the real heights of its rows, so nothing shifts mid-glide. */
  settle(remeasureRows?: () => boolean): void {
    if (!this.snapshot) {
      return
    }
    if (this.passes < MAX_MEASURE_PASSES && remeasureRows?.()) {
      this.passes += 1
      const waiting = this.snapshot
      // The next commit runs before this. It only plays here if that commit never comes.
      queueMicrotask(() => {
        if (this.snapshot === waiting) {
          this.play()
        }
      })
      return
    }
    this.play()
  }

  /** Plays the difference between the captured transcript and the committed one. */
  private play(): void {
    const { snapshot: captured, ghosts } = this
    this.passes = 0
    this.snapshot = null
    if (!captured || !ghosts) {
      return
    }
    const itemsNow = transcriptItems(ghosts.column)
    const snapshot = withRenewedItems(captured, itemsNow)
    const { kind, viewport } = snapshot
    const reduced = readPrefersReducedMotion()
    const glide = reduced ? REDUCED_HOLD : kind === 'restore' ? RESTORE_GLIDE : EXIT_GLIDE
    const offsets = measureOffsets(itemsNow, snapshot)
    // Everything is measured before anything starts to move.
    const senderMoves = planSenderMoves({
      before: snapshot.senders,
      presentBefore: new Set(snapshot.items.map(({ item }) => messageRowOf(item))),
      returned: snapshot.returned,
      offsets,
      glide,
      reduced
    })
    const rides = [...snapshot.ghostTops].map(([ghost, before]) => ({
      ghost,
      drift: before - ghost.host.getBoundingClientRect().top,
      ride: rideOf(ghost.below, offsets)
    }))
    this.addGhosts(snapshot, offsets, senderMoves.handedOver, glide, reduced)
    this.addLostSenders(snapshot, offsets, senderMoves, glide, reduced)
    for (const { ghost, drift, ride } of rides) {
      ghost.host.style.top = `${Number.parseFloat(ghost.host.style.top) + drift - ride}px`
      glideFrom(ghost.host, ride, glide)
    }
    for (const [item, { distance, rect }] of offsets) {
      // Wide enough that a reader who scrolls meanwhile still meets rows in step.
      const travelled = { ...rect, top: Math.min(rect.top, rect.top + distance) - NEARBY_PX }
      travelled.height += Math.abs(distance) + NEARBY_PX * 2
      if (intersect(travelled, viewport)) {
        glideFrom(item, distance, glide)
        const badge = burstBadgeBeside(item)
        if (badge) {
          glideFrom(badge, distance, glide)
        }
      }
    }
    senderMoves.play()
    for (const [item] of offsets) {
      const ids = messageIdsOf(item)
      ids.filter((id) => snapshot.returned.has(id)).forEach((id) => this.left.delete(id))
      // A burst that is changing shape draws its own bubbles.
      if (allIn(ids, snapshot.returned) && !isBurstMoving(item)) {
        enterRow(messageRowOf(item), senderMoves.received, reduced)
      }
    }
  }

  private addGhosts(
    snapshot: Snapshot,
    offsets: ReadonlyMap<HTMLElement, RowOffset>,
    handedOver: ReadonlySet<HTMLElement>,
    glide: GlideSpec,
    reduced: boolean
  ): void {
    if (snapshot.kind !== 'exit') {
      return
    }
    const datesNow = new Set([...offsets.keys()].map(dateLabelOf))
    snapshot.items.forEach(({ item, ids, visual, rect }, index) => {
      const date = dateLabelOf(item)
      const left =
        ids.length > 0 ? allIn(ids, snapshot.removed) : date === null || !datesNow.has(date)
      if (item.isConnected || !left || !intersect(rect, snapshot.viewport)) {
        return
      }
      const below = snapshot.items.slice(index + 1).map((next) => next.item)
      snapshot.ghosts.add(
        {
          element: visual,
          rect,
          below,
          senderHandedOver: handedOver.has(visual),
          vapor: snapshot.vapors.get(visual) ?? null
        },
        snapshot.scroller,
        reduced ? REDUCED_FADE : PLAIN_FADE,
        rideOf(below, offsets),
        glide
      )
    })
  }

  /** A row that joins the run above loses its name and avatar. They fade where they were. */
  private addLostSenders(
    snapshot: Snapshot,
    offsets: ReadonlyMap<HTMLElement, RowOffset>,
    { handedOver, shownNow }: SenderMoves,
    glide: GlideSpec,
    reduced: boolean
  ): void {
    for (const { row, drawn } of snapshot.senders) {
      if (!row.isConnected || shownNow.has(row) || handedOver.has(row)) {
        continue
      }
      const below = [...offsets.keys()].filter((item) => item.contains(row))
      for (const { element, rect } of drawn) {
        if (intersect(rect, snapshot.viewport)) {
          snapshot.ghosts.add(
            { element, rect, below, senderHandedOver: false, vapor: null },
            snapshot.scroller,
            reduced ? REDUCED_FADE : PLAIN_FADE,
            rideOf(below, offsets),
            glide
          )
        }
      }
    }
  }

  /** Drops everything on screen, such as when the reader opens another conversation. */
  reset(): void {
    this.snapshot = null
    this.left.clear()
    this.ghosts?.ghosts.clear()
    this.ghosts = null
  }
}
