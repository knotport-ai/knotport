// Every tuned number of the streaming text effects, by effect. Lengths in em are of the text's size.

/** Soft edge: the newest letters fade up from nothing over this many letters… */
export const SOFT_EDGE_LETTERS = 18
/** …and carry the theme's tint for this many times as many, clearing towards the text color. */
export const SOFT_EDGE_TINT_REACH = 2.4
/** How much of the newest letter's color is the theme accent. */
export const SOFT_EDGE_TINT_PERCENT = 85

/** Decode: the newest letters show stand-ins of about their own width. */
export const DECODE_TAIL_LETTERS = 7
export const DECODE_FLICKER_MS = 55
export const DECODE_STRENGTH = 0.55
/** The oldest stand-in is drawn at full strength, the newest at this share of it. */
export const DECODE_NEWEST_SHARE = 0.55
/** More new text than this at once is shown as it is. */
export const DECODE_MAX_NEW_LETTERS = 200

/** The edge crosses the words of the last step this closely behind them, in seconds, so letters
 *  move every frame while Markdown is drawn only once a step. */
export const EDGE_LAG_S = 0.1
export const EDGE_FOLLOW = 12

/** Blur in: a word turns solid over the first, and sharp over the second (its first 60%). The
 *  durations themselves are in streaming-text.css. */
export const BLUR_IN_MS = 400
/** Words that one reveal step brings start this far apart in all, so they read as continuous. */
export const BLUR_IN_STAGGER_MS = 60

/** Rise: each phrase lifts into place; the next starts after the time its letters take to write. */
export const RISE_MS = 500
