import { useEffect, useState } from 'react'
import { WAIT_LEAVE_MS } from '../streaming-text-defaults'
import '../streaming-text.css'
import { NativeChatRoseFigure } from './NativeChatRoseFigure'

/** The figure beside "Thinking". Any component that takes a `className` can stand here. */
const NativeChatWaitFigure = NativeChatRoseFigure

const FIGURE_CLASS = 'size-[1.5em] shrink-0 text-chat-foreground'

/** The wait before an agent writes: a figure, and a label a light passes over. The live line that
 *  holds it waits 300 ms, so a quick first chunk never flashes it. */
export function NativeChatWaitState({
  label,
  labelId
}: {
  label: string
  labelId?: string
}): React.JSX.Element {
  return (
    <span data-native-chat-wait="" className="inline-flex min-w-0 items-center gap-1.5">
      <NativeChatWaitFigure className={FIGURE_CLASS} />
      <span id={labelId} className="native-chat-wait-label min-w-0 truncate text-chat-foreground">
        {label}
      </span>
    </span>
  )
}

/** The figure fading where it stood as the wait ends; nothing at any other time. */
export function NativeChatWaitLeaving({ waiting }: { waiting: boolean }): React.JSX.Element | null {
  const [state, setState] = useState({ waiting, leaving: false })
  if (state.waiting !== waiting) {
    setState({ waiting, leaving: !waiting })
  }
  const { leaving } = state
  useEffect(() => {
    if (!leaving) {
      return
    }
    const timer = setTimeout(() => setState({ waiting: false, leaving: false }), WAIT_LEAVE_MS)
    return () => clearTimeout(timer)
  }, [leaving])
  return leaving ? (
    <span
      aria-hidden="true"
      className="native-chat-wait-leaving pointer-events-none absolute inset-y-0 left-0 flex items-center"
    >
      <NativeChatWaitFigure className={FIGURE_CLASS} />
    </span>
  ) : null
}
