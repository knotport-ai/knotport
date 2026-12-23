import { useLayoutEffect, useState } from 'react'
import { nativeChatStepSeconds } from '../../../../../../shared/native-chat/transcript/turns/native-chat-live-steps'

/** Whole seconds since the step began, turning over on the step's own seconds rather than the page's
 *  shared clock, so the line last shows the number the finished step is printed with. A held clock
 *  reads zero until its start is known, and runs on from there in the same element. */
export function useStepSeconds(startedAt: number | null, held: boolean): number | null {
  const [seconds, setSeconds] = useState<number | null>(held ? 0 : null)
  useLayoutEffect(() => {
    if (startedAt === null) {
      setSeconds(held ? 0 : null)
      return
    }
    let timer: ReturnType<typeof setTimeout>
    const count = (): void => {
      const now = Date.now()
      setSeconds(nativeChatStepSeconds(startedAt, now))
      timer = setTimeout(count, 1_000 - (Math.max(0, now - startedAt) % 1_000))
    }
    count()
    return () => clearTimeout(timer)
  }, [held, startedAt])
  return seconds
}
