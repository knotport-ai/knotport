/** Easing rate of the foot line toward its place: y += (target - y) * (1 - e^(-18 dt)). */
export const FOOT_FOLLOW_RATE = 18
/** Under the gap between rows (16px), so a line still catching up never covers a printed step. */
export const FOOT_FOLLOW_LIMIT_PX = 12
const SETTLED_PX = 0.1

/** Where the line belongs on screen: beside the content's end while the transcript follows it, since
 *  the scroll then takes up whatever the content grew by. */
export function footTargetY(input: {
  contentY: number
  scrollHeight: number
  clientHeight: number
  followingEnd: boolean
}): number {
  return input.followingEnd
    ? input.contentY - Math.max(0, input.scrollHeight - input.clientHeight)
    : input.contentY
}

/** How far from its place the line is drawn right after that place moved. */
export function footOffsetAfterMove(offset: number, from: number, to: number): number {
  return Math.min(FOOT_FOLLOW_LIMIT_PX, Math.max(-FOOT_FOLLOW_LIMIT_PX, offset + from - to))
}

export function stepFootOffset(offset: number, seconds: number): number {
  const next = offset * Math.exp(-FOOT_FOLLOW_RATE * seconds)
  return Math.abs(next) < SETTLED_PX ? 0 : next
}
