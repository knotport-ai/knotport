import { AspectMedia } from '@/components/ui/aspect-media'
import { useState } from 'react'
import { AlertTriangle, CheckCircle2, Clock, Download, FileText, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { SmartTruncate } from '@/components/ui/smart-truncate'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { showDownloadedFileToast } from '@/lib/files/download/downloaded-file-toast'
import type { PrivateModeClient } from './private-mode-rpc'
import { formatByteSize, type PrivateFileAttachmentItem } from './private-mode-types'

export type PrivateFileAttachmentCardProps = {
  item: PrivateFileAttachmentItem
  onSaveReceivedFile?: (
    transferId: string
  ) => ReturnType<NonNullable<PrivateModeClient['saveReceivedFile']>>
}

export function PrivateFileAttachmentCard({
  item,
  onSaveReceivedFile
}: PrivateFileAttachmentCardProps): React.JSX.Element {
  const t = useTranslate()
  const [saving, setSaving] = useState(false)
  const isError = item.status === 'error'
  const isSending = item.status === 'sending'
  const isQueued = item.status === 'queued_offline'
  const isReceived = item.status === 'received'
  const isDirectRequiredError = item.errorCode === 'FILE_REQUIRES_DIRECT_TRANSPORT'

  const saveFile = async (): Promise<void> => {
    if (!onSaveReceivedFile || saving) {
      return
    }
    setSaving(true)
    try {
      const result = await onSaveReceivedFile(item.transferId)
      if (!result.canceled) {
        showDownloadedFileToast(result.destinationPath)
      }
    } catch {
      toast.error(t('people.privateMode.file.saveError', 'Could not save private file.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      data-private-file-card={item.transferId}
      data-private-file-status={item.status}
      className={cn(
        'rounded-xl px-3.5 py-2.5 text-xs',
        isError ? 'bg-destructive/8 text-foreground' : 'bg-surface-raised text-foreground'
      )}
    >
      {item.previewDataUrl ? (
        <div className="mb-2 overflow-hidden rounded-lg bg-surface-inner">
          <AspectMedia
            src={item.previewDataUrl}
            alt={item.fileName}
            ratio={16 / 10}
            maxHeight={208}
            fit="cover"
          />
        </div>
      ) : null}
      <div className="flex items-start gap-2.5">
        <div
          className={cn(
            'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg',
            isError
              ? 'bg-destructive/10 text-destructive'
              : 'bg-chat-mention-surface text-chat-mention-ink'
          )}
        >
          {isError ? (
            <AlertTriangle className="size-3.5" aria-hidden />
          ) : (
            <FileText className="size-3.5" aria-hidden />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <SmartTruncate
              mode="path"
              text={item.fileName}
              className="font-medium text-foreground"
            />
            <span className="shrink-0 tabular-nums text-2xs text-muted-foreground">
              {formatByteSize(item.totalBytes)}
            </span>
          </div>

          {isSending ? (
            <div className="mt-2 space-y-1">
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-theme-accent transition-[width] duration-150"
                  style={{ width: `${Math.max(5, Math.min(100, item.progressPercent))}%` }}
                />
              </div>
              <div className="flex items-center gap-1 text-2xs text-muted-foreground">
                <Loader2 className="size-3 animate-spin" aria-hidden />
                <span>{t('people.privateMode.file.sending', 'Encrypting and transferring…')}</span>
              </div>
            </div>
          ) : isError ? (
            <p
              role="alert"
              data-private-file-error=""
              className="mt-1 text-2xs leading-relaxed text-destructive"
            >
              {isDirectRequiredError
                ? t(
                    'people.privateMode.file.directRequired',
                    'Files over 100 MiB require a direct peer-to-peer connection. Stateless relay is capped at 100 MiB.'
                  )
                : (item.errorMessage ??
                  t('people.privateMode.file.failed', 'Private file transfer failed.'))}
            </p>
          ) : (
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-2xs text-muted-foreground">
              {isQueued ? (
                <span className="inline-flex items-center gap-1 text-status-warning-text">
                  <Clock className="size-3 shrink-0" aria-hidden />
                  <span>
                    {t(
                      'people.privateMode.delivery.queuedLocally',
                      'Queued locally · delivers when peer is online (zero server storage)'
                    )}
                  </span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-status-success">
                  <CheckCircle2 className="size-3 shrink-0" aria-hidden />
                  <span>
                    {isReceived
                      ? t('people.privateMode.file.received', 'Received')
                      : item.transport === 'stateless_relay'
                        ? t('people.privateMode.delivery.sentRelay', 'Sent via stateless relay')
                        : t('people.privateMode.delivery.sentDirect', 'Sent direct')}
                  </span>
                </span>
              )}
              {item.fileSha256 ? (
                <span
                  data-private-file-hash=""
                  title={`SHA-256: ${item.fileSha256}`}
                  className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-3xs text-muted-foreground"
                >
                  SHA-256 {item.fileSha256.slice(0, 8)}
                </span>
              ) : null}
            </div>
          )}
        </div>
        {isReceived && onSaveReceivedFile ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={saving}
            onClick={() => void saveFile()}
          >
            {saving ? <Loader2 className="animate-spin" aria-hidden /> : <Download aria-hidden />}
            {t('people.privateMode.file.save', 'Save file')}
          </Button>
        ) : null}
      </div>
    </div>
  )
}
