import {
  followStreamingTextPace,
  STREAMING_TEXT_MIN_RATE,
  STREAMING_TEXT_SPEED
} from '../../../../../shared/native-chat/transcript/row-content/native-chat-adaptive-pace'
import { EDGE_FOLLOW, EDGE_LAG_S } from './streaming-text-defaults'

/** A stretch of letters and the edge crossing it. A letter's look depends only on how far the edge
 *  of its own stretch is past it, and an edge only moves on, so no letter is ever played twice. */
export type TextEdge = { from: number; to: number; at: number }

export type TextEdges = { edges: readonly TextEdge[]; length: number; rate: number }

/** Text already on screen when the effect starts is settled. */
export function settledTextEdges(length: number): TextEdges {
  return { edges: [], length, rate: STREAMING_TEXT_MIN_RATE }
}

/** Letters from `from` on are new. New text continues the last edge unless that edge has already
 *  run past the old end; then it gets its own, and the letters before it finish on theirs. */
export function growTextEdges(state: TextEdges, length: number, from = state.length): TextEdges {
  const start = Math.min(from, length)
  const kept = state.edges
    .filter((edge) => edge.from < start)
    .map((edge) => (edge.to > start ? { ...edge, to: start } : edge))
  if (length === start) {
    return { ...state, edges: kept, length }
  }
  const last = kept.at(-1)
  const edges =
    last && last.to === start && last.at <= start
      ? [...kept.slice(0, -1), { ...last, to: length }]
      : [...kept, { from: start, to: length, at: start }]
  return { ...state, edges, length }
}

/** Moves every edge on by `dt` seconds and drops those `reach` letters past their stretch. */
export function advanceTextEdges(state: TextEdges, dt: number, reach: number): TextEdges {
  const last = state.edges.at(-1)
  if (!last) {
    return state
  }
  const rate = followStreamingTextPace(
    state.rate,
    Math.max(0, last.to - last.at),
    dt,
    EDGE_LAG_S,
    EDGE_FOLLOW
  )
  const clearing = Math.max(rate, STREAMING_TEXT_SPEED) * dt
  const edges = state.edges
    .map((edge) => ({
      ...edge,
      // Behind the newest text it keeps the pace; past it, it clears what it colored.
      at:
        edge === last && edge.at < edge.to
          ? Math.min(edge.to, edge.at + rate * dt)
          : edge.at + clearing
    }))
    .filter((edge) => edge.at < edge.to + reach)
  return { ...state, edges, rate }
}

/** How many letters the edge is past the letter at `at`: negative before it is reached, and
 *  undefined once the letter is settled. */
export function lettersPastEdge(state: TextEdges, at: number): number | undefined {
  const edge = state.edges.find(({ from, to }) => at >= from && at < to)
  return edge && edge.at - at
}

/** The first letter an edge may still change; the text's end when none does. */
export function firstUnsettledLetter(state: TextEdges, reach: number): number {
  return state.edges.reduce(
    (first, edge) => Math.min(first, Math.max(edge.from, Math.floor(edge.at - reach))),
    state.length
  )
}
