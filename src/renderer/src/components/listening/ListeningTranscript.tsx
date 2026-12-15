import { useEffect, useState } from 'react'
import { FileText } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { translate } from '@/i18n/i18n'

export function ListeningTranscript({
  id,
  file = false
}: {
  id: string
  file?: boolean
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState<string>()
  const bridge = window.api?.speech?.listening
  useEffect(() => {
    if (!open || !bridge) {
      return
    }
    let current = true
    const reset = (): void => {
      current = false
      setText(undefined)
      setOpen(false)
    }
    const off = bridge.onReset(reset)
    void bridge.transcript(id, 'read').then(
      (content) => {
        if (current) {
          setText(content || 'No finalized speech yet.')
        }
      },
      () => {
        if (current) {
          setText('Could not open the private transcript.')
        }
      }
    )
    return () => {
      current = false
      off()
    }
  }, [bridge, id, open])
  return (
    <>
      <Button
        type="button"
        size="xs"
        variant="ghost"
        className={file ? 'w-full justify-start' : undefined}
        onClick={() => {
          setText(undefined)
          setOpen(true)
        }}
      >
        <FileText />
        {file ? 'listening-transcript.txt' : translate('listeningCopilot.transcript', 'Transcript')}
      </Button>
      {open && (
        <Dialog
          open
          onOpenChange={(next) => {
            setOpen(next)
            if (!next) {
              setText(undefined)
            }
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Transcript</DialogTitle>
              <DialogDescription>Private to this chat on this Mac · Times in UTC</DialogDescription>
            </DialogHeader>
            <div className="scrollbar-sleek max-h-[60vh] select-text overflow-auto whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere]">
              {text ?? 'Loading transcript…'}
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}
