import { useId, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogError } from '@/components/ui/dialog-parts'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import type { SharedSpacesApi, SpaceSummary } from './shared-spaces-model'
import { collaborationErrorMessage } from './shared-spaces-errors'

export function CreateSpaceDialog({
  open,
  onOpenChange,
  api,
  onCreated
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  api: SharedSpacesApi
  onCreated: (space: SpaceSummary) => void
}): React.JSX.Element {
  const t = useTranslate()
  const titleId = useId()
  const descriptionId = useId()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (): Promise<void> => {
    const trimmed = title.trim()
    if (!trimmed || busy) {
      return
    }
    setBusy(true)
    setError(null)
    try {
      const space = await api.createSpace({
        title: trimmed,
        ...(description.trim() ? { description: description.trim() } : {})
      })
      setTitle('')
      setDescription('')
      onCreated(space)
      onOpenChange(false)
    } catch (caught) {
      setError(collaborationErrorMessage(caught, t, 'space'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent size="form">
        <DialogHeader>
          <DialogTitle>{t('sharedSpaces.create.title', 'Create shared space')}</DialogTitle>
          <DialogDescription>
            {t(
              'sharedSpaces.create.description',
              'A private place for people you invite: a conversation, file versions and approved bot results.'
            )}
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={titleId} variant="dialog-field">
              {t('sharedSpaces.create.name', 'Space name')}
            </Label>
            <Input
              id={titleId}
              density="compact"
              value={title}
              maxLength={80}
              autoFocus
              placeholder={t('sharedSpaces.create.namePlaceholder', 'Project name')}
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={descriptionId} variant="dialog-field">
              {t('sharedSpaces.create.about', 'About (optional)')}
            </Label>
            <Textarea
              id={descriptionId}
              value={description}
              maxLength={500}
              rows={2}
              className="min-h-14 resize-none"
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          {error ? <DialogError>{error}</DialogError> : null}
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => onOpenChange(false)}
            >
              {t('sharedSpaces.cancel', 'Cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={busy || !title.trim()}>
              {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
              {t('sharedSpaces.create.submit', 'Create space')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
