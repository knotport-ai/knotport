// The owner's exit-motion choice bound to a card's close: play its effect, then drop it from the list
// in the same task. Reduced motion (the OS preference) is read on every close, so it always wins.
import { useCallback, useEffect, useMemo } from 'react'
import { useAppStore } from '@/store/index'
import {
  cardExitEffectFor,
  type CardExitAction,
  type CardExitPreferences,
  type CardExitShape
} from '../../../../shared/settings/card-exit-motion'
import { playCardExit } from './card-exit-motion'
import { removeCardAtOnce } from './card-exit-removals'
import { EXIT_ITEM_ATTR } from './exit-reflow'
import { armCardExitWarmup } from './exit-warmup'

export type CardExit = {
  /** The card or row element, or any element inside it (the clicked button). */
  from: Element | null
  action: CardExitAction
  /** Where the pointer was, in client px; null for keyboard and menu closes. */
  point?: { x: number; y: number } | null
  /** The card's identity in its lists. */
  key: string
  /** The card's state as it closed; a host read showing a different one shows it again. */
  signature: string
}

export function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/** Marks a full-width list row (`wide-row`): it slides away whatever effect the owner chose. */
export const EXIT_SHAPE_ATTR = 'data-exit-motion-shape'

function exitShape(el: HTMLElement): CardExitShape {
  return el.getAttribute(EXIT_SHAPE_ATTR) === 'wide-row' ? 'wide-row' : 'card'
}

/** The card element an exit starts from: the marked card around `from`. */
export function exitCardElement(from: Element | null): HTMLElement | null {
  return from?.closest<HTMLElement>(`[${EXIT_ITEM_ATTR}="card"]`) ?? null
}

/** Plays one exit for these preferences, without touching any list. */
export function playExit(
  exit: Omit<CardExit, 'signature'>,
  preferences: CardExitPreferences | null | undefined
): void {
  const element = exitCardElement(exit.from)
  if (element) {
    const shape = exitShape(element)
    playCardExit({
      element,
      action: exit.action,
      effect: cardExitEffectFor(exit.action, preferences, prefersReducedMotion(), shape),
      point: exit.point ?? null,
      key: exit.key,
      shape
    })
  }
}

/** Plays one exit for these preferences and drops the card at once; returns the restore. */
export function leaveCard(
  exit: CardExit,
  preferences: CardExitPreferences | null | undefined
): () => void {
  playExit(exit, preferences)
  return removeCardAtOnce(exit.key, exit.signature)
}

function useCardExitPreferences(): CardExitPreferences {
  useEffect(armCardExitWarmup, [])
  const cardExitMotion = useAppStore((state) => state.settings?.cardExitMotion)
  const cardExitCancelEffect = useAppStore((state) => state.settings?.cardExitCancelEffect)
  return useMemo(
    () => ({ cardExitMotion, cardExitCancelEffect }),
    [cardExitMotion, cardExitCancelEffect]
  )
}

/** Close a card: its exit plays and it leaves its lists in the same task. */
export function useCardExitMotion(): (exit: CardExit) => () => void {
  const preferences = useCardExitPreferences()
  return useCallback((exit: CardExit) => leaveCard(exit, preferences), [preferences])
}

/** Only the exit, for a card its own list drops (Hide from board). */
export function useCardExitPlayer(): (exit: Omit<CardExit, 'signature'>) => void {
  const preferences = useCardExitPreferences()
  return useCallback(
    (exit: Omit<CardExit, 'signature'>) => playExit(exit, preferences),
    [preferences]
  )
}

/** The pointer position of a click, or null when the keyboard pressed the button. */
export function clickPoint(event: {
  clientX: number
  clientY: number
  detail: number
}): { x: number; y: number } | null {
  return event.detail > 0 ? { x: event.clientX, y: event.clientY } : null
}
