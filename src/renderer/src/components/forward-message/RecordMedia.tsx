import { SizedImage } from '@/components/ui/sized-image'
import { useState } from 'react'
import { FileText, Image, Mic } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import type { Media } from './batch-attachments'
import { SmartTruncate } from '@/components/ui/smart-truncate'

export function RecordMedia({ file }: { file: Media }) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const Icon = file.kind === 'image' ? Image : file.kind === 'voice' ? Mic : FileText
  return (
    <div className="mt-2">
      <button
        type="button"
        className="inline-flex max-w-full items-center gap-2 rounded-xl bg-foreground/5 px-3 py-2 text-[13px] disabled:opacity-100"
        disabled={!file.dataUrl}
        aria-expanded={file.dataUrl ? open : undefined}
        onClick={() => setOpen(!open)}
      >
        <Icon className="size-4 shrink-0" />
        <SmartTruncate mode="path" text={file.name} />
        <span className="shrink-0 text-xs text-muted-foreground">
          {!file.dataUrl
            ? t('batch.nameOnly', 'Name only')
            : open
              ? t('batch.collapse', 'Collapse')
              : t('batch.preview', 'Preview')}
        </span>
      </button>
      {open &&
        file.dataUrl &&
        (file.kind === 'image' ? (
          <div className="mt-2 w-fit max-w-full overflow-hidden rounded-xl">
            <SizedImage
              alt={file.name}
              className="max-w-full object-contain"
              maxHeight={288}
              pendingHeight={96}
              src={file.dataUrl}
            />
          </div>
        ) : (
          <audio aria-label={file.name} className="mt-2 max-w-full" controls src={file.dataUrl} />
        ))}
    </div>
  )
}
