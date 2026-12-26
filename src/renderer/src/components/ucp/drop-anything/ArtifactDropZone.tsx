// Where anything comes in: drop a file or folder, choose one, type a path or an https:// address,
// or paste a manifest or document. Nothing is asked about what it is; the preview says.
import { useState } from 'react'
import { ClipboardPaste, FileUp, FolderUp } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { usePublishLocalPathPicker } from '../use-publish-file-picker'
import type { ArtifactSourceInput } from '../network-artifact-rpc'

/** A typed line: an https:// address, or a local path. */
export function sourceFromLine(line: string): ArtifactSourceInput | null {
  const trimmed = line.trim()
  if (!trimmed) {
    return null
  }
  return /^https:\/\//i.test(trimmed) ? { url: trimmed } : { path: trimmed }
}

/** Pasted text: a manifest object stays a manifest, anything else is read by its shape. */
export function sourceFromPaste(text: string): ArtifactSourceInput | null {
  if (!text.trim()) {
    return null
  }
  return { text }
}

export function ArtifactDropZone({
  line,
  onLineChange,
  onSource,
  pickLocalPath,
  pickLocalDirectory
}: {
  line: string
  onLineChange: (line: string) => void
  onSource: (source: ArtifactSourceInput | null) => void
  pickLocalPath?: () => Promise<string | null>
  pickLocalDirectory?: () => Promise<string | null>
}): React.JSX.Element {
  const t = useTranslate()
  const [dragging, setDragging] = useState(false)
  const [pasting, setPasting] = useState(false)
  const [pasted, setPasted] = useState('')
  const picker = usePublishLocalPathPicker({
    pickLocalPath,
    pickLocalDirectory,
    onPicked: (picked) => {
      onLineChange(picked)
      onSource(sourceFromLine(picked))
    }
  })

  const onDrop = (event: React.DragEvent): void => {
    event.preventDefault()
    setDragging(false)
    const getPath = window.api?.fs?.getPathForFile
    const file = event.dataTransfer.files[0]
    const dropped = file && getPath ? getPath(file) : ''
    if (dropped) {
      onLineChange(dropped)
      onSource(sourceFromLine(dropped))
      return
    }
    const text = event.dataTransfer.getData('text/plain')
    if (text) {
      onLineChange(text.trim())
      onSource(sourceFromLine(text))
    }
  }

  return (
    <div
      data-artifact-drop-zone={dragging ? 'over' : ''}
      onDragOver={(event) => {
        event.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
      className={cn(
        'flex flex-col gap-2 rounded-xl px-3.5 py-3 transition-colors',
        dragging ? 'bg-accent' : 'bg-surface-inner'
      )}
    >
      <div className="text-[13px] font-medium text-foreground">
        {t('ucp.artifact.dropTitle', 'Drop anything')}
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {t(
          'ucp.artifact.dropHint',
          'A file or folder, an https:// address, or pasted text. Kinds, operations, schemas and risk are read from the bytes.'
        )}
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        <Input
          value={line}
          onChange={(event) => onLineChange(event.target.value)}
          onBlur={() => onSource(sourceFromLine(line))}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              onSource(sourceFromLine(line))
            }
          }}
          placeholder={t('ucp.artifact.linePlaceholder', 'Path or https:// address')}
          aria-label={t('ucp.artifact.linePlaceholder', 'Path or https:// address')}
          density="compact"
          variant="code"
          className="min-w-48 flex-1"
        />
        {picker.canBrowseFileOrDir ? (
          <Button
            type="button"
            variant="secondary-pill"
            size="xs"
            onClick={picker.browseLocalPath}
            disabled={picker.picking}
          >
            <FileUp className="size-3" aria-hidden />
            {t('ucp.artifact.chooseFile', 'Choose…')}
          </Button>
        ) : null}
        {picker.canBrowseSeparateFolder ? (
          <Button
            type="button"
            variant="secondary-pill"
            size="xs"
            onClick={picker.browseLocalFolder}
            disabled={picker.picking}
          >
            <FolderUp className="size-3" aria-hidden />
            {t('ucp.artifact.chooseFolder', 'Folder…')}
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-pressed={pasting}
          onClick={() => setPasting((prev) => !prev)}
        >
          <ClipboardPaste className="size-3" aria-hidden />
          {t('ucp.artifact.paste', 'Paste')}
        </Button>
      </div>
      {pasting ? (
        <Textarea
          value={pasted}
          onChange={(event) => setPasted(event.target.value)}
          onBlur={() => onSource(sourceFromPaste(pasted))}
          placeholder={t(
            'ucp.artifact.pastePlaceholder',
            'A manifest, OpenAPI document, agent card or Markdown'
          )}
          aria-label={t('ucp.artifact.paste', 'Paste')}
          rows={4}
          variant="code"
        />
      ) : null}
    </div>
  )
}
