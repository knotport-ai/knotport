import { useCallback, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { writeClipboardRichContent } from '@/lib/clipboard/clipboard-rich-text'
import { cn } from '@/lib/class-names'
import { richCopyOfMarkdown } from '../../../../../../shared/native-chat/copy/rich-copy-markdown-reader'
import { useNativeChatPaneLifetimeEffect } from '../../pane/ownership/native-chat-pane-lifetime'

/** Copies a draft as its author wrote it: formatted where it is pasted into mail, plain elsewhere. */
export function NativeChatDraftCopyButton({
  source,
  ready
}: {
  source: string
  /** False while more of the draft may still arrive: half a mail is never copied. */
  ready: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const [copied, setCopied] = useState(false)
  const resetTimer = useRef<number | undefined>(undefined)
  useNativeChatPaneLifetimeEffect(
    useCallback(() => {
      return () => window.clearTimeout(resetTimer.current)
    }, [])
  )

  const copy = async (): Promise<void> => {
    const content = richCopyOfMarkdown(source)
    if (!content) {
      return
    }
    try {
      await writeClipboardRichContent(content)
    } catch {
      // Best effort, as the row's Copy is: the clipboard can refuse an unfocused window.
      return
    }
    setCopied(true)
    window.clearTimeout(resetTimer.current)
    resetTimer.current = window.setTimeout(() => setCopied(false), 1500)
  }

  const label = t('components.native-chat.draft.copy', 'Copy draft')
  return (
    <>
      <span role="status" className="sr-only">
        {copied ? t('components.native-chat.copyMessage.copied', 'Copied') : ''}
      </span>
      <button
        type="button"
        disabled={!ready}
        onClick={() => void copy()}
        aria-label={label}
        title={label}
        className={cn(
          'flex size-6 shrink-0 items-center justify-center rounded-md text-chat-foreground-faint transition-colors enabled:hover:bg-accent enabled:hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40',
          copied && 'text-status-success'
        )}
      >
        {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      </button>
    </>
  )
}
