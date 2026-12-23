import type { NativeChatFrameLoop } from '../../../../../shared/native-chat/transcript/row-content/native-chat-reveal-scheduler'

/** The one animation frame every streaming reply, text effect and wait figure in the window shares.
 *  Each request runs once; with none waiting, no frame is asked for. */
function createStreamingTextFrameLoop(): NativeChatFrameLoop {
  const waiting = new Map<number, (at: number) => void>()
  let nextId = 0
  let frame: number | undefined
  const run = (at: number): void => {
    frame = undefined
    // Steps asked for while these run belong to the next frame.
    const due = [...waiting]
    waiting.clear()
    for (const [id, step] of due) {
      if (cancelled.has(id)) {
        continue
      }
      step(at)
    }
    cancelled.clear()
  }
  const cancelled = new Set<number>()
  return {
    request: (step) => {
      waiting.set(++nextId, step)
      frame ??= requestAnimationFrame(run)
      return nextId
    },
    cancel: (id) => {
      if (!waiting.delete(id)) {
        cancelled.add(id)
      }
      if (waiting.size === 0 && frame !== undefined) {
        cancelAnimationFrame(frame)
        frame = undefined
      }
    }
  }
}

export const streamingTextFrameLoop = createStreamingTextFrameLoop()
