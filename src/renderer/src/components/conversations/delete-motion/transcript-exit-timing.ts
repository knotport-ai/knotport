// Timing for messages leaving and returning to a transcript. All times count from the commit that
// removed or restored the row.

export type GlideSpec = { delay: number; duration: number; easing: string }

/** Neighbors close the gap a deleted message leaves. */
export const EXIT_GLIDE: GlideSpec = {
  delay: 40,
  duration: 280,
  easing: 'cubic-bezier(.3, 0, .15, 1)'
}

/** Neighbors make room for a message the server refused to delete. */
export const RESTORE_GLIDE: GlideSpec = {
  delay: 0,
  duration: 220,
  easing: 'cubic-bezier(.22, 1, .36, 1)'
}

export const RESTORE_ENTRANCE: GlideSpec = { ...RESTORE_GLIDE, delay: 60, duration: 180 }

/** Reduced motion: rows hold their place while the message fades, then take their new place at once. */
export const REDUCED_HOLD: GlideSpec = { delay: 0, duration: 120, easing: 'steps(1, end)' }
export const REDUCED_FADE: GlideSpec = { delay: 0, duration: 120, easing: 'linear' }

/** A name or avatar that has no earlier place to travel from. */
export const SENDER_FADE_IN: GlideSpec = { delay: 40, duration: 220, easing: 'linear' }

/** Whatever leaves without vapor: a date line, an avatar, or a large batch of messages. */
export const PLAIN_FADE: GlideSpec = {
  delay: 0,
  duration: 110,
  easing: 'cubic-bezier(.3, 0, .6, 1)'
}

export const VAPOR_LIFETIME_MS = 260
export const VAPOR_MAX_MOTES = 5200
export const VAPOR_MAX_PICTURE_MOTES = 3600
/** Vapor already on screen above which a further delete fades instead. */
export const VAPOR_MAX_ACTIVE = 2
/** A larger batch fades together rather than dissolving message by message. */
export const VAPOR_MAX_BATCH = 4
