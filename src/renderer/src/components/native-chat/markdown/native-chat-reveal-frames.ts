import { streamingTextFrameLoop } from '../streaming-text/streaming-text-frame-loop'
import {
  createNativeChatRevealScheduler,
  documentInputPending
} from '../../../../../shared/native-chat/transcript/row-content/native-chat-reveal-scheduler'

/** Text arrives every 60 ms; stepping faster would parse and draw the reply again between arrivals. */
const ARRIVAL_STEP_MS = 60
/** A reply that renders slowly leaves most of the thread to typing and scrolling. Until a reply
 *  switches to its saves (a 100 ms step), steps stay under 0.4 s apart, so none is a visible pause. */
const REVEAL_BUSY_SHARE = 1 / 4

/** Every streaming reply in the window steps on one clock and shares that one busy share. */
export const revealFrames = createNativeChatRevealScheduler(
  ARRIVAL_STEP_MS,
  REVEAL_BUSY_SHARE,
  documentInputPending,
  streamingTextFrameLoop
)
