import { useCallback, useEffect, useRef, useState } from 'react'
import type { MessageView } from '../../../../shared/conversations/chat-view'
import {
  copyMessageAttachments,
  messageCopySources
} from '@/lib/clipboard/attachments/chat-attachment-copy'

async function writeText(text: string): Promise<boolean> {
  try {
    const write = window.api?.ui?.writeClipboardText
    await (write ? write(text) : navigator.clipboard.writeText(text))
    return true
  } catch {
    return false
  }
}

/** The message toolbar's Copy: its words, or the image or file of a message that has none. */
export function useMessageCopy(message: MessageView): { copied: boolean; copy: () => void } {
  const [copied, setCopied] = useState(false)
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const stopTimer = useCallback(() => {
    if (resetTimer.current !== null) {
      clearTimeout(resetTimer.current)
      resetTimer.current = null
    }
  }, [])
  useEffect(() => stopTimer, [stopTimer])
  const copy = useCallback(() => {
    const done = message.body.trim()
      ? writeText(message.body)
      : copyMessageAttachments(messageCopySources(message))
    void done.then((ok) => {
      if (ok) {
        stopTimer()
        setCopied(true)
        resetTimer.current = setTimeout(() => setCopied(false), 1500)
      }
    })
  }, [message, stopTimer])
  return { copied, copy }
}
