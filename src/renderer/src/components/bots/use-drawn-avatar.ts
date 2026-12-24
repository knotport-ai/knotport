// What a drawn avatar shows: its state's motion while it may move, else that state held still.
import { useEffect, useMemo, useState } from 'react'
import { botUploadVersion } from '../../../../shared/bot-avatar'
import { animatedAvatarSrc } from '../../../../shared/avatars/drawing/animated-avatar'
import {
  AVATAR_STILL_SECONDS,
  type AvatarDrawingState
} from '../../../../shared/avatars/drawing/avatar-drawing-motion'
import type { AvatarDrawing } from '../../../../shared/avatars/drawing/avatar-drawing-sanitizer'
import type { BotUpload } from './bot-avatar-image'
import { useDrawingMotion } from './bot-face-motion'
import type { ChiefOfStaffAvatarState } from './chief-of-staff-avatar'
import { useFaceMoves } from './use-face-moves'

/** How long a finished bot celebrates before it settles. */
const HAPPY_MS = 4800

const DRAWING_STATES: Record<ChiefOfStaffAvatarState, AvatarDrawingState> = {
  idle: 'idle',
  working: 'working',
  'needs-you': 'needs-you',
  done: 'happy'
}

/** `state` as the drawing plays it. Work that ends while the avatar shows is celebrated once; work
 *  found already done is not. */
function usePlayedState(state: ChiefOfStaffAvatarState, thinking: boolean): AvatarDrawingState {
  const [seen, setSeen] = useState(state)
  const [celebrating, setCelebrating] = useState(false)
  if (seen !== state) {
    setSeen(state)
    setCelebrating(state === 'done')
  }
  useEffect(() => {
    if (!celebrating) {
      return
    }
    const timer = setTimeout(() => setCelebrating(false), HAPPY_MS)
    return () => clearTimeout(timer)
  }, [celebrating])
  return state === 'done' && !celebrating
    ? 'idle'
    : state === 'working' && thinking
      ? 'thinking'
      : DRAWING_STATES[state]
}

export function drawnAvatarStill(drawing: AvatarDrawing, state: AvatarDrawingState): string {
  return animatedAvatarSrc(drawing, state, AVATAR_STILL_SECONDS[state])
}

/** The image a bot with a moving drawing shows now; null for any other picture. */
export function useDrawnAvatarSrc(
  upload: BotUpload | null,
  avatar: string | null,
  {
    state,
    thinking = false,
    lively = false,
    large = false
  }: {
    state: ChiefOfStaffAvatarState
    thinking?: boolean
    /** Breathes and blinks while idle too. */
    lively?: boolean
    /** Shown larger than a row's face. */
    large?: boolean
  }
): string | null {
  const drawing = upload?.drawing ?? null
  const played = usePlayedState(state, thinking)
  const moves = useFaceMoves(drawing !== null && (lively || played !== 'idle'))
  const motion = useDrawingMotion(moves ? drawing : null, botUploadVersion(avatar), played, large)
  const still = useMemo(
    // At rest the saved PNG is the same picture, so there is nothing to draw.
    () => (drawing && played !== 'idle' ? drawnAvatarStill(drawing, played) : null),
    [drawing, played]
  )
  return motion ?? still ?? (drawing ? (upload?.src ?? null) : null)
}
