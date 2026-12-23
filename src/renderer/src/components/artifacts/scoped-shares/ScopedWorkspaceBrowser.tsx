import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, FileText, Folder } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { requireCollaboration } from '@/lib/collaboration/require-collaboration'
import type {
  ScopedWorkspaceRequest,
  ScopedWorkspaceResult
} from '../../../../../shared/conversations/collaboration-workspace-wire'

type FileView = Extract<ScopedWorkspaceResult, { kind: 'text' }> & { path: string }
type DirectoryEntries = Extract<ScopedWorkspaceResult, { kind: 'entries' }>['entries']
type FileRequest = Extract<ScopedWorkspaceRequest, { path: string }>

export function ScopedWorkspaceBrowser({
  shareId,
  readOnly
}: {
  shareId: string
  readOnly: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const [directory, setDirectory] = useState('')
  const [entries, setEntries] = useState<DirectoryEntries>([])
  const [file, setFile] = useState<FileView | null>(null)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<'unavailable' | 'conflict' | 'saved' | null>(null)
  const active = useRef(0)

  const run = async (request: FileRequest): Promise<void> => {
    const api = window.api?.collaboration
    if (!api) {
      return
    }
    const generation = ++active.current
    setBusy(true)
    setStatus(null)
    const result = await requireCollaboration(api.shares.workspace({ shareId, request })).catch(
      () => ({ kind: 'unavailable' as const })
    )
    if (generation !== active.current) {
      return
    }
    setBusy(false)
    switch (result.kind) {
      case 'entries':
        setDirectory(request.path)
        setEntries(result.entries)
        setFile(null)
        break
      case 'text':
        setFile({ ...result, path: request.path })
        setDraft(result.text)
        break
      case 'saved':
        if (request.action === 'write') {
          setFile((current) =>
            current ? { ...current, text: request.text, signature: result.signature } : null
          )
          setStatus('saved')
        }
        break
      case 'conflict':
      case 'unavailable':
        setStatus(result.kind)
        break
      case 'published':
      case 'run_requested':
        setStatus('unavailable')
        break
    }
  }

  useEffect(
    () => () => {
      active.current += 1
    },
    []
  )
  const dirty = file !== null && file.text !== draft
  const parent = directory.split('/').slice(0, -1).join('/')
  const label = file
    ? (file.path.split('/').at(-1) ?? file.path)
    : directory || t('collaboration.workspace.root', 'Workspace files')

  return (
    <section className="space-y-2 rounded-md bg-muted/35 p-2" aria-busy={busy}>
      <div className="flex items-center gap-2">
        {file || directory ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            disabled={busy || dirty}
            aria-label={t('collaboration.workspace.back', 'Back to folder')}
            onClick={() => void run({ action: 'list', path: file ? directory : parent })}
          >
            <ArrowLeft className="size-3.5" aria-hidden />
          </Button>
        ) : null}
        <span className="min-w-0 flex-1 truncate font-medium text-settings-body">{label}</span>
        {file && !readOnly && file.writable ? (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={busy || !dirty}
            onClick={() =>
              void run({ action: 'write', path: file.path, text: draft, signature: file.signature })
            }
          >
            {t('collaboration.workspace.save', 'Save')}
          </Button>
        ) : null}
        {file && dirty ? (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={busy}
            onClick={() => setDraft(file.text)}
          >
            {t('collaboration.workspace.discard', 'Discard changes')}
          </Button>
        ) : null}
        <Button
          type="button"
          size="xs"
          variant="ghost"
          disabled={busy || dirty}
          onClick={() =>
            void run(
              file ? { action: 'read', path: file.path } : { action: 'list', path: directory }
            )
          }
        >
          {entries.length || file
            ? t('collaboration.workspace.refresh', 'Refresh')
            : t('collaboration.workspace.open', 'Browse files')}
        </Button>
      </div>
      {file ? (
        <Textarea
          aria-label={label}
          value={draft}
          readOnly={readOnly || !file.writable || busy}
          onChange={(event) => setDraft(event.target.value)}
          variant="code"
          className="max-h-52 min-h-20"
        />
      ) : (
        <ul className="max-h-40 overflow-y-auto scrollbar-sleek">
          {entries.map((entry) => {
            const Icon = entry.directory ? Folder : FileText
            const path = directory ? `${directory}/${entry.name}` : entry.name
            return (
              <li key={entry.name}>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  className="w-full justify-start"
                  disabled={busy}
                  onClick={() => void run({ action: entry.directory ? 'list' : 'read', path })}
                >
                  <Icon aria-hidden />
                  <span className="truncate">{entry.name}</span>
                </Button>
              </li>
            )
          })}
        </ul>
      )}
      {status ? (
        <p role="status" className="text-settings-detail text-muted-foreground">
          {status === 'conflict'
            ? t(
                'collaboration.workspace.conflict',
                'This file changed on the host. Keep your draft or discard it to refresh.'
              )
            : status === 'saved'
              ? t('collaboration.workspace.saved', 'File saved.')
              : t(
                  'collaboration.workspace.unavailable',
                  'The file or host is unavailable. Refresh to try again.'
                )}
        </p>
      ) : null}
    </section>
  )
}
