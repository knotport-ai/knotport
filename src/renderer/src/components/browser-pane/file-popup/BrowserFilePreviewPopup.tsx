import { useEffect, useState, Suspense } from 'react'
import { Download, ExternalLink, FolderOpen, RotateCw, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { SmartTruncate } from '@/components/ui/smart-truncate'
import { useTranslate } from '@/i18n/use-translate'
import { readRuntimeFileContent } from '@/runtime/files/reads/runtime-file-read-client'
import { statRuntimePath } from '@/runtime/files/metadata/runtime-file-metadata-client'
import type { RuntimeReadableFileContent } from '@/runtime/files/runtime-file-client-types'
import {
  getRevealInFileManagerLabel,
  revealInFileManager
} from '@/lib/files/os-open/reveal-in-file-manager'
import { withUncHostConfirmation } from '@/lib/files/access/unc-host-confirmation'
import { userNamedFileAccess } from '@/lib/files/access/local-file-access'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import { nativeChatAttachmentPreviewKind } from '../../../../../shared/native-chat/attachments/native-chat-attachment-preview-kind'
import { BrowserFilePreviewContent } from './BrowserFilePreviewContent'
import {
  closeBrowserFilePreview,
  useBrowserFilePreview,
  type BrowserFilePreview
} from './browser-file-preview'

const LOCAL_CONTEXT = {
  target: { kind: 'local' } as const,
  worktreeId: undefined,
  worktreePath: undefined
}

type PreviewResult =
  | { status: 'ready'; path: string; content: RuntimeReadableFileContent }
  | { status: 'unsupported'; path: string }
  | { status: 'unavailable' }

async function readPreview(file: BrowserFilePreview): Promise<PreviewResult> {
  const kind = nativeChatAttachmentPreviewKind(file.name)
  // Shared archives can be saved without fetching a preview copy.
  if ('download' in file && kind === 'none') {
    return { status: 'unsupported', path: '' }
  }
  const path = 'path' in file ? file.path : await file.fetchPath()
  const access = 'contained' in file && file.contained ? undefined : userNamedFileAccess()
  const stat = await withUncHostConfirmation(() =>
    statRuntimePath(LOCAL_CONTEXT, path, access, { wakeWslDistro: true })
  )
  if (stat.isDirectory) {
    return { status: 'unavailable' }
  }
  if (kind === 'none') {
    return { status: 'unsupported', path }
  }
  const content = await readRuntimeFileContent({
    ...LOCAL_CONTEXT,
    filePath: path,
    access,
    pageOversizedBinary: kind === 'pdf' || kind === 'image',
    wakeWslDistro: true
  })
  return { status: 'ready', path, content }
}

export function BrowserFilePreviewPopup(): React.JSX.Element | null {
  const file = useBrowserFilePreview((state) => state.file)
  return file ? <FilePreviewDialog file={file} /> : null
}

function FilePreviewDialog({ file }: { file: BrowserFilePreview }): React.JSX.Element {
  const t = useTranslate()
  const close = () => closeBrowserFilePreview(file)
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<{
    file: BrowserFilePreview
    attempt: number
    result: PreviewResult
  } | null>(null)
  const [actionError, setActionError] = useState(false)
  useEffect(() => {
    let current = true
    const finish = (result: PreviewResult) => {
      if (current) {
        setLoaded({ file, attempt, result })
      }
    }
    void readPreview(file).then(finish, () => finish({ status: 'unavailable' }))
    return () => {
      current = false
    }
  }, [attempt, file])

  const result = loaded?.file === file && loaded.attempt === attempt ? loaded.result : null
  const path = result && 'path' in result ? result.path : ''
  const run = (action: () => Promise<void>) => {
    setActionError(false)
    void action().catch(() => {
      if (useBrowserFilePreview.getState().file === file) {
        setActionError(true)
      }
    })
  }
  const reloadLabel = t('menu.reload', 'Reload')
  const openLabel = t('browser.filePreview.open', 'Open in default app')
  const revealLabel = getRevealInFileManagerLabel(t)
  const closeLabel = t('auto.components.ui.dialog.f26c4baeda', 'Close')
  const downloadLabel = t('auto.components.right.sidebar.FileExplorerRow.c2112579f6', 'Download')

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        surface="opaque-panel"
        showCloseButton={false}
        aria-describedby={undefined}
        overlayScrim="file-preview"
        className="flex h-[min(44rem,calc(100dvh-7rem))] flex-col overflow-hidden sm:max-w-[min(54rem,calc(100vw-3rem))]"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (event.target instanceof HTMLElement) {
            event.target.focus({ preventScroll: true })
          }
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          file.focusReturn?.focus({ preventScroll: true })
        }}
      >
        <div className="flex h-11 shrink-0 items-center gap-1 px-3">
          <DialogTitle size="compact" className="mr-auto ml-1 min-w-0">
            <SmartTruncate mode="path" text={file.name} />
          </DialogTitle>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={reloadLabel}
            title={reloadLabel}
            onClick={() => {
              setActionError(false)
              setAttempt((n) => n + 1)
            }}
          >
            <RotateCw className="size-4" aria-hidden />
          </Button>
          {'download' in file ? (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={downloadLabel}
              title={downloadLabel}
              onClick={() => run(file.download)}
            >
              <Download className="size-4" aria-hidden />
            </Button>
          ) : (
            <>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={openLabel}
                title={openLabel}
                disabled={!path}
                onClick={() =>
                  run(async () => {
                    if (!(await window.api.shell.openFilePath(path, LOCAL_EXECUTION_HOST_ID))) {
                      throw new Error('Open failed')
                    }
                  })
                }
              >
                <ExternalLink className="size-4" aria-hidden />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={revealLabel}
                title={revealLabel}
                disabled={!path}
                onClick={() => run(() => revealInFileManager(path, LOCAL_EXECUTION_HOST_ID))}
              >
                <FolderOpen className="size-4" aria-hidden />
              </Button>
            </>
          )}
          <DialogClose asChild>
            <Button variant="ghost" size="icon-sm" aria-label={closeLabel} title={closeLabel}>
              <X className="size-4" aria-hidden />
            </Button>
          </DialogClose>
        </div>
        {actionError ? (
          <p role="alert" className="px-4 pb-2 text-sm text-muted-foreground">
            {t('browser.filePreview.actionFailed', 'Could not complete the file action.')}
          </p>
        ) : null}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-muted/30">
          {!result ? (
            <PreviewLoading />
          ) : result.status === 'ready' ? (
            <Suspense fallback={<PreviewLoading />}>
              <BrowserFilePreviewContent
                path={result.path}
                name={file.name}
                content={result.content}
                onClose={close}
              />
            </Suspense>
          ) : (
            <p
              role={result.status === 'unavailable' ? 'alert' : undefined}
              className="m-auto px-6 text-center text-sm text-muted-foreground"
            >
              {result.status === 'unavailable'
                ? t('browser.filePreview.unavailable', 'This file is missing or could not be read.')
                : t(
                    'browser.filePreview.unsupported',
                    'Preview is unavailable for this file type.'
                  )}
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function PreviewLoading(): React.JSX.Element {
  const t = useTranslate()
  return (
    <div role="status" className="m-auto flex items-center gap-2 text-sm text-muted-foreground">
      <LoadingSpinner className="size-4" />
      {t('components.native-chat.attachmentPreview.loading', 'Loading attachment…')}
    </div>
  )
}
