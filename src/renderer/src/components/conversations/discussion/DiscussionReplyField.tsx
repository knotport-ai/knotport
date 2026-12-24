// A small field for one answer or note inside a discussion's timeline: Enter sends, Shift+Enter breaks.
import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'

export function DiscussionReplyField({
  label,
  placeholder,
  send,
  cancel,
  optional = false,
  busy,
  autoFocus = false,
  maxLength,
  onSend,
  onCancel
}: {
  label: string
  placeholder: string
  send: string
  cancel?: string
  /** Whether it may be sent empty. */
  optional?: boolean
  busy: boolean
  autoFocus?: boolean
  maxLength: number
  /** Resolves to whether it arrived; the words stay when it did not. */
  onSend: (text: string) => Promise<boolean>
  onCancel?: () => void
}): React.JSX.Element {
  const id = useId()
  const [text, setText] = useState('')
  const ready = !busy && (optional || text.trim().length > 0)
  const submit = async (): Promise<void> => {
    if (ready && (await onSend(text.trim()))) {
      setText('')
    }
  }
  return (
    <form
      data-discussion-reply=""
      className="flex flex-col gap-1.5 rounded-lg bg-foreground/[0.045] px-2.5 pt-2 pb-1.5 focus-within:bg-foreground/[0.065] dark:bg-foreground/[0.06]"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <Textarea
        id={id}
        variant="embedded-compact"
        rows={1}
        value={text}
        placeholder={placeholder}
        maxLength={maxLength}
        // The button or link that opened this field asked for it.
        autoFocus={autoFocus}
        className="field-sizing-content max-h-40 min-h-[18px]"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault()
            void submit()
          } else if (event.key === 'Escape' && onCancel) {
            event.stopPropagation()
            onCancel()
          }
        }}
      />
      <div className="flex justify-end gap-1">
        {cancel && onCancel ? (
          <Button type="button" variant="ghost-muted" size="composer-pill" onClick={onCancel}>
            {cancel}
          </Button>
        ) : null}
        <Button type="submit" variant="secondary-pill" size="composer-pill" disabled={!ready}>
          {send}
        </Button>
      </div>
    </form>
  )
}
