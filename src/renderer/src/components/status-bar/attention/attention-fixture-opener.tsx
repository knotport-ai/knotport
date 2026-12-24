import { useRef } from 'react'
import {
  StatusBarAttentionPresenter,
  type StatusBarAttentionHandlers,
  type StatusBarAttentionInput
} from './StatusBarAttention'

/** A plain button that opens the panel, standing in for the control center in component fixtures. */
export function AttentionFixtureOpener({
  input,
  handlers
}: {
  input: StatusBarAttentionInput
  handlers: StatusBarAttentionHandlers
}): React.JSX.Element {
  const anchorRef = useRef<HTMLButtonElement>(null)
  return (
    <StatusBarAttentionPresenter input={input} handlers={handlers} anchorRef={anchorRef}>
      {({ notice, open }) =>
        notice ? (
          <button ref={anchorRef} type="button" data-status-bar-attention="" onClick={open}>
            {notice.label}
          </button>
        ) : null
      }
    </StatusBarAttentionPresenter>
  )
}
