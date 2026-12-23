import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  KEPT_PROMPT_VIEWS,
  useNativeChatViewState
} from '../pane/ownership/native-chat-view-memory'
import { approvalDetailPreview } from '../../../../../shared/agent-session/requests/prompts/agent-session-approval-detail-preview'
import {
  nativeChatApprovalArguments,
  type NativeChatApprovalArgument
} from './native-chat-approval-plain-detail'
import type { ChatApproval } from '../../../../../shared/native-chat/input/native-chat-interactive-prompt'
import { readShellApprovalDetail } from '../../../../../shared/agent-session/requests/prompts/agent-session-approval-shell-detail'

/** A quiet approval's clamped detail: a shell call's command, its other arguments, and whether Details shows. */
export function useNativeChatApprovalQuietDetail(
  approval: ChatApproval,
  /** A quiet card clamps its detail; a full card shows none here. */
  quiet: boolean,
  /** Names the prompt within its chat tab, so a released chat returns with its detail as the reader left it. */
  memoryKey?: string
): {
  /** The request as stored: a command, a diff, or a detail that is no named input. */
  text: string | null
  /** The call's named arguments: beside a shell command all but the command, otherwise in place of `text`. */
  otherArguments: NativeChatApprovalArgument[] | null
  textRef: React.RefObject<HTMLDivElement | null>
  otherArgumentsRef: React.RefObject<HTMLDivElement | null>
  open: boolean
  setOpen: (open: boolean) => void
  showsToggle: boolean
} {
  const [open, setOpen] = useNativeChatViewState(
    memoryKey === undefined ? undefined : `approval-detail:${memoryKey}`,
    false,
    KEPT_PROMPT_VIEWS
  )
  const [clamped, setClamped] = useState(false)
  const detail = quiet ? (approval.detail ?? null) : null
  const { toolName, description } = approval
  const textRef = useRef<HTMLDivElement>(null)
  const otherArgumentsRef = useRef<HTMLDivElement>(null)
  const shellDetail = useMemo(
    () => (detail === null ? null : readShellApprovalDetail(detail, toolName, description)),
    [detail, toolName, description]
  )
  const storedArguments = shellDetail ? shellDetail.otherArguments : detail
  const otherArguments = useMemo(
    () => (storedArguments === null ? null : nativeChatApprovalArguments(storedArguments)),
    [storedArguments]
  )
  const text = shellDetail ? shellDetail.command : otherArguments === null ? detail : null
  useLayoutEffect(() => {
    const nodes = [textRef.current, otherArgumentsRef.current].filter((node) => node !== null)
    if (nodes.length === 0 || open) {
      return undefined
    }
    const measure = (): void =>
      setClamped(nodes.some((node) => node.scrollHeight > node.clientHeight + 1))
    measure()
    // A narrower pane can wrap a short command past the clamp.
    if (typeof ResizeObserver === 'undefined') {
      return undefined
    }
    const observer = new ResizeObserver(measure)
    for (const node of nodes) {
      observer.observe(node)
    }
    return () => observer.disconnect()
  }, [text, otherArguments, open])
  const showsToggle =
    (text !== null || otherArguments !== null) &&
    (open || clamped || (text !== null && approvalDetailPreview(text) !== text))
  return { text, otherArguments, textRef, otherArgumentsRef, open, setOpen, showsToggle }
}
