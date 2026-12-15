import { useEffect, useState } from 'react'
import { FileText } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ListeningButton } from './ListeningButton'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'

const transcriptFilename = 'listening-transcript.txt'

export function ListeningTranscript({
  id,
  file = false
}: {
  id: string
  file?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const label = t('listeningCopilot.transcript', 'Transcript')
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
          setText(content || t('listeningCopilot.emptyTranscript', 'No finalized speech yet.'))
        }
      },
      () => {
        if (current) {
          setText(t('listeningCopilot.transcriptError', 'Could not open the private transcript.'))
        }
      }
    )
    return () => {
      current = false
      off()
    }
  }, [bridge, id, open, t])
  const show = (): void => {
    setText(undefined)
    setOpen(true)
  }
  return (
    <>
      {file ? (
        <Button
          type="button"
          size="xs"
          variant="ghost"
          className="w-full justify-start"
          onClick={show}
        >
          <FileText />
          {transcriptFilename}
        </Button>
      ) : (
        <ListeningButton label={label} onClick={show}>
          <FileText />
        </ListeningButton>
      )}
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
              <DialogTitle>{label}</DialogTitle>
              <DialogDescription>
                {t(
                  'listeningCopilot.transcriptPrivacy',
                  'Private to this chat on this Mac · Times in {{timeZone}}',
                  { timeZone: 'UTC' }
                )}
              </DialogDescription>
            </DialogHeader>
            <div className="scrollbar-sleek max-h-[60vh] select-text overflow-auto whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere]">
              {text ?? t('listeningCopilot.loadingTranscript', 'Loading transcript…')}
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}
