import { nextPacedFrame, pacedFrames } from '@/lib/window-activity/paced-frames'
import type { NativeChatFrameLoop } from '../../../../../shared/native-chat/transcript/row-content/native-chat-reveal-scheduler'

/** Text moves smoothly at this rate; a faster display would only draw the same letters again. */
const FRAMES_PER_SECOND = 60

let lastFrame = -Infinity

/** The frames every streaming reply, text effect and wait figure in the window shares. Each request runs once. */
export const streamingTextFrameLoop: NativeChatFrameLoop = {
  request: (step) =>
    pacedFrames.request(
      (at) => {
        lastFrame = at
        step(at)
      },
      nextPacedFrame(lastFrame, FRAMES_PER_SECOND)
    ),
  cancel: (id) => pacedFrames.cancel(id)
}
