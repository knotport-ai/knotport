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
          <img
            alt={file.name}
            className="mt-2 max-h-72 max-w-full rounded-xl object-contain"
            src={file.dataUrl}
          />
        ) : (
          <audio aria-label={file.name} className="mt-2 max-w-full" controls src={file.dataUrl} />
        ))}
    </div>
  )
}
