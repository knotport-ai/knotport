import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { requireCollaboration } from '@/lib/collaboration/require-collaboration'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import type {
  CollaborationShare,
  SpaceSummary
} from '../../../../../shared/conversations/collaboration-wire'
import {
  publishChatDocument,
  stageChatDocument,
  type StagedChatDocument
} from '../../conversations/files/chat-document-attachment-operations'

export function ScopedShareActions({
  share
}: {
  share: CollaborationShare
}): React.JSX.Element | null {
  const t = useTranslate()
  const canRun = share.effectiveScopes.includes('run_bot')
  const canPublish = share.effectiveScopes.includes('publish_output')
  const [prompt, setPrompt] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [destinations, setDestinations] = useState<SpaceSummary[]>([])
  const [destination, setDestination] = useState(share.spaceId ?? '')
  const [selectedName, setSelectedName] = useState<string | null>(null)
  const runId = useRef<string | null>(null)
  const staged = useRef<{
    spaceId: string
    document: StagedChatDocument
    operationId: string
  } | null>(null)

  useEffect(() => {
    const api = window.api?.collaboration
    if (!api || !canPublish) {
      return
    }
    let current = true
    void Promise.all([
      requireCollaboration(api.spaces.list({})).then(({ items }) => items),
      share.spaceId
        ? requireCollaboration(api.spaces.get({ spaceId: share.spaceId }))
            .then((space) => [space])
            .catch(() => [])
        : []
    ])
      .then(([list, bound]) => {
        if (current) {
          setDestinations([
            ...new Map(
              [...bound, ...list]
                .filter((space) => space.permissions.publish)
                .map((space) => [space.spaceId, space])
            ).values()
          ])
        }
      })
      .catch(() => {})
    return () => {
      current = false
    }
  }, [canPublish, share.spaceId])

  const requestBotRun = async (): Promise<void> => {
    const api = window.api?.collaboration
    if (!api || busy || !prompt.trim()) {
      return
    }
    setBusy(true)
    setStatus(null)
    try {
      const operationId = (runId.current ??= createNonSecureContextUuid())
      const result = await requireCollaboration(
        api.shares.workspace({
          shareId: share.shareId,
          request: { action: 'run', operationId, prompt }
        })
      )
      if (result.kind !== 'run_requested') {
        throw new Error('SHARE_HOST_UNAVAILABLE')
      }
      setStatus(
        t('collaboration.shares.runRequested', 'Run requested. Replies arrive in Private Mode.')
      )
      setPrompt('')
      runId.current = null
    } catch {
      setStatus(t('collaboration.shares.runUnavailable', 'Could not request this run. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  const publish = async (): Promise<void> => {
    const api = window.api?.collaboration
    if (!api || !destination || busy) {
      return
    }
    setBusy(true)
    setStatus(null)
    try {
      if (staged.current?.spaceId !== destination) {
        const selection = await requireCollaboration(api.files.select())
        if (!selection) {
          return
        }
        setSelectedName(selection.name)
        staged.current = {
          spaceId: destination,
          document: stageChatDocument(selection),
          operationId: createNonSecureContextUuid()
        }
      }
      const { spaceId, operationId, document } = staged.current
      const { fileId, revisionId } = await publishChatDocument(spaceId, document)
      const result = await requireCollaboration(
        api.shares.workspace({
          shareId: share.shareId,
          request: { action: 'publish', operationId, spaceId, fileId, revisionId }
        })
      )
      if (result.kind !== 'published') {
        setStatus(
          t(
            'collaboration.shares.publishWaiting',
            'The file is saved in the destination. Try again to post its activity link.'
          )
        )
        return
      }
      setStatus(t('collaboration.shares.outputPosted', 'Output posted.'))
      setSelectedName(null)
      staged.current = null
    } catch {
      setStatus(t('collaboration.shares.publishFailed', 'Could not publish this file. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  if (!canRun && !canPublish) {
    return null
  }
  return (
    <div className="space-y-3">
      {canRun ? (
        <div className="space-y-1.5">
          <Textarea
            aria-label={t('collaboration.shares.runInstructions', 'Instructions for the bot')}
            value={prompt}
            disabled={busy}
            maxLength={8000}
            onChange={(event) => {
              setPrompt(event.target.value)
              runId.current = null
            }}
          />
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={busy || !prompt.trim()}
            onClick={() => void requestBotRun()}
          >
            {t('collaboration.shares.scope.run', 'Run the bot')}
          </Button>
        </div>
      ) : null}
      {canPublish ? (
        <div className="flex flex-wrap gap-2">
          <Select
            value={destination}
            onValueChange={setDestination}
            disabled={busy || selectedName !== null}
          >
            <SelectTrigger
              className="w-44"
              size="xs"
              aria-label={t('collaboration.shares.destination', 'Output destination')}
            >
              <SelectValue
                placeholder={t('collaboration.shares.destination', 'Output destination')}
              />
            </SelectTrigger>
            <SelectContent>
              {destinations.map((space) => (
                <SelectItem key={space.spaceId} value={space.spaceId}>
                  {space.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={busy || !destinations.some((space) => space.spaceId === destination)}
            onClick={() => void publish()}
          >
            {t('collaboration.shares.scope.publish', 'Publish output')}
          </Button>
          {selectedName ? (
            <span className="self-center truncate text-muted-foreground text-settings-detail">
              {selectedName}
            </span>
          ) : null}
        </div>
      ) : null}
      {status ? (
        <p role="status" className="text-settings-detail text-muted-foreground">
          {status}
        </p>
      ) : null}
    </div>
  )
}
