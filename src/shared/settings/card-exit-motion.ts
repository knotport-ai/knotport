// How a task card or item row leaves its list when the owner closes it. Done peels it off like a
// sticker; Cancel and Dismiss use the chosen destructive effect. Subtle peels everything, Off and the
// OS reduced-motion preference fade it out in 120 ms. A full-width list row only slides aside as it
// fades: a peel or a fire across the whole page is too much.

export const CARD_EXIT_MOTIONS = ['expressive', 'subtle', 'off'] as const
export type CardExitMotion = (typeof CARD_EXIT_MOTIONS)[number]

export const CARD_EXIT_CANCEL_EFFECTS = ['burn', 'plume', 'blocks'] as const
export type CardExitCancelEffect = (typeof CARD_EXIT_CANCEL_EFFECTS)[number]

/** What the owner did to the card: Done and Hide keep the work, Cancel and Dismiss end it. */
export type CardExitAction = 'done' | 'hide' | 'cancel' | 'dismiss'

export type CardExitEffect = 'peel' | 'burn' | 'plume' | 'blocks' | 'slide' | 'fade'
/** What is leaving: a card (a Board card, a Home row) or a full-width row (a Tasks list row). */
export type CardExitShape = 'card' | 'wide-row'

export type CardExitMotionSettings = {
  /** How a closed task card or item row leaves its list; absent means Expressive. */
  cardExitMotion?: CardExitMotion
  /** Cancel and Dismiss's effect while the exit motion is Expressive; absent means Burn. */
  cardExitCancelEffect?: CardExitCancelEffect
}

export const DEFAULT_CARD_EXIT_MOTION: CardExitMotion = 'expressive'
export const DEFAULT_CARD_EXIT_CANCEL_EFFECT: CardExitCancelEffect = 'burn'

export function normalizeCardExitMotion(value: unknown): CardExitMotion {
  return value === 'subtle' || value === 'off' ? value : DEFAULT_CARD_EXIT_MOTION
}

export function normalizeCardExitCancelEffect(value: unknown): CardExitCancelEffect {
  return value === 'plume' || value === 'blocks' ? value : DEFAULT_CARD_EXIT_CANCEL_EFFECT
}

export type CardExitPreferences = {
  cardExitMotion?: unknown
  cardExitCancelEffect?: unknown
}

/** The effect one exit plays. Reduced motion always wins, whatever the setting says. */
export function cardExitEffectFor(
  action: CardExitAction,
  preferences: CardExitPreferences | null | undefined,
  reducedMotion: boolean,
  shape: CardExitShape = 'card'
): CardExitEffect {
  const motion = normalizeCardExitMotion(preferences?.cardExitMotion)
  if (reducedMotion || motion === 'off') {
    return 'fade'
  }
  if (shape === 'wide-row') {
    return 'slide'
  }
  if (motion === 'subtle' || action === 'done' || action === 'hide') {
    return 'peel'
  }
  return normalizeCardExitCancelEffect(preferences?.cardExitCancelEffect)
}

/** A settings write's exit-motion fields, normalized at the store boundary; absent keys stay absent. */
export function cardExitMotionUpdates(updates: CardExitPreferences): {
  cardExitMotion?: CardExitMotion
  cardExitCancelEffect?: CardExitCancelEffect
} {
  return {
    ...('cardExitMotion' in updates
      ? { cardExitMotion: normalizeCardExitMotion(updates.cardExitMotion) }
      : {}),
    ...('cardExitCancelEffect' in updates
      ? { cardExitCancelEffect: normalizeCardExitCancelEffect(updates.cardExitCancelEffect) }
      : {})
  }
}
