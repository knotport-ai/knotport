import { isSpacelessScriptChar } from '../../../../../shared/native-chat/transcript/row-content/native-chat-text-reveal'
import {
  DECODE_FLICKER_MS,
  DECODE_NEWEST_SHARE,
  DECODE_STRENGTH,
  DECODE_TAIL_LETTERS
} from './streaming-text-defaults'

// Stand-ins are picked from letters about as wide as the one they stand for.
const REGULAR = 'acenorsuvxz0235689=+*'
const NARROW = 'il1!:;|.'
const WIDE = '光海夜灯塔船远风雨石门星月山水云火木金土声色影时空心手言行万千百'
const NARROW_LETTER = /[ijlftrI1!.,;:'’"|()[\]-]/
const WIDE_PUNCTUATION = /[\u3000-\u303f\uff00-\uffef]/

function hash(a: number, b: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35)
  h = Math.imul(h ^ (h >>> 13), 0x27d4eb2f)
  return (h ^ (h >>> 16)) >>> 0
}

/** The stand-in for `letter` at offset `at`: the same for a whole flicker beat, however often it is
 *  asked for. */
export function decodeStandIn(letter: string, at: number, now: number): string {
  const first = letter[0] ?? ''
  const set = WIDE_PUNCTUATION.test(first)
    ? NARROW
    : isSpacelessScriptChar(first)
      ? WIDE
      : NARROW_LETTER.test(first)
        ? NARROW
        : REGULAR
  return set[hash(at, Math.floor(now / DECODE_FLICKER_MS)) % set.length]!
}

/** Stand-ins grow stronger towards the moment the letter itself shows. */
export function decodeOpacity(past: number): number {
  const t = Math.min(1, Math.max(0, past / DECODE_TAIL_LETTERS))
  return DECODE_STRENGTH * (DECODE_NEWEST_SHARE + (1 - DECODE_NEWEST_SHARE) * t)
}
