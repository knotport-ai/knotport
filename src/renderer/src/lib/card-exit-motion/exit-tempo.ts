// Everyday timings (ms): quick enough to clear several cards in a row, long enough to read as one gesture.
import type { CardExitEffect } from '../../../../shared/settings/card-exit-motion'
import type { SpringConfig } from './exit-math'

// `closeAt` is when the neighbours start closing the gap: once most of the card has left, so they
// never slide under what is still burning, dissolving or stuck down.
export type BurnTempo = {
  total: number
  ignite: number
  front: number
  closeAt: number
  emit: number
}
export type PlumeTempo = { total: number; dissolve: number; closeAt: number; emit: number }
export type BlocksTempo = { total: number; impact: number; closeAt: number; emit: number }
export type PeelTempo = {
  total: number
  stroke: number
  detach: number
  closeAt: number
  residue: number
}
export type FadeTempo = { total: number; closeAt: number }
/** A full-width row slides `distance` px aside as it fades. */
export type SlideTempo = { total: number; distance: number; closeAt: number }

export type ExitTempo = {
  burn: BurnTempo
  plume: PlumeTempo
  blocks: BlocksTempo
  peel: PeelTempo
  slide: SlideTempo
  fade: FadeTempo
  /** Neighbours closing the gap. */
  spring: SpringConfig
  /** Neighbours tugged or pushed by the effect, then settling back. */
  nudge: SpringConfig
}

export const EVERYDAY_TEMPO: ExitTempo = {
  burn: { total: 820, ignite: 30, front: 430, closeAt: 400, emit: 0.7 },
  plume: { total: 650, dissolve: 380, closeAt: 300, emit: 0.7 },
  blocks: { total: 700, impact: 45, closeAt: 70, emit: 0.75 },
  peel: { total: 560, stroke: 300, detach: 130, closeAt: 340, residue: 300 },
  slide: { total: 220, distance: 18, closeAt: 140 },
  fade: { total: 120, closeAt: 70 },
  spring: { freq: 3.1, zeta: 0.78 },
  nudge: { freq: 3.8, zeta: 0.5 }
}

/**
 * Reduced motion, Off and a wide row's slide: neighbours close the gap critically damped, with no
 * overshoot to catch the eye.
 */
export const REDUCED_TEMPO: ExitTempo = {
  ...EVERYDAY_TEMPO,
  spring: { freq: 4.2, zeta: 1 },
  nudge: { freq: 4, zeta: 1 }
}

/** When the neighbours start closing the gap, from the start of the exit. */
export function reflowDelay(effect: CardExitEffect, tempo: ExitTempo): number {
  return tempo[effect].closeAt
}
