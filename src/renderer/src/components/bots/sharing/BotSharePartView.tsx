// One part's exact text, as it goes out, with its flagged lines marked.
import { useEffect, useState } from 'react'
import { type BotRef, useStableBotRef } from '@/lib/bot-hosts'
import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/Skeleton'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { BotSharePartFile } from '../../../../../shared/bots/bot-package'
import { botShareFlagLabel } from './bot-share-flags'
import { viewBotSharePart } from './bot-share-rpc'
import { BotShareFlagNote } from './BotShareRows'

function NumberedText({
  text,
  flags
}: {
  text: string
  flags: BotSharePartFile['flags']
}): React.JSX.Element {
  const flagged = new Map(flags.map((flag) => [flag.line, flag.kind]))
  const lines = text.replace(/\n$/, '').split('\n')
  return (
    <pre className="scrollbar-sleek max-h-72 overflow-auto rounded-md bg-surface-inner p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-all">
      {lines.map((line, index) => {
        const kind = flagged.get(index + 1)
        return (
          <div key={index} className="flex gap-3">
            <span className="w-5 shrink-0 text-right text-muted-foreground select-none">
              {index + 1}
            </span>
            <span
              className={cn(
                'min-w-0 flex-1',
                kind &&
                  (kind === 'secret'
                    ? 'rounded-sm bg-destructive/10'
                    : 'rounded-sm bg-status-warning-background')
              )}
            >
              {line || ' '}
            </span>
          </div>
        )
      })}
    </pre>
  )
}

function FileBody({ file }: { file: Pick<BotSharePartFile, 'text' | 'flags'> }): React.JSX.Element {
  const t = useTranslate()
  if (file.text === null) {
    return (
      <p className="rounded-md bg-surface-inner p-3 text-xs text-badge-neutral">
        {t('bots.share.binaryFile', 'Not text, so it isn’t shown.')}
      </p>
    )
  }
  const kinds = [...new Set(file.flags.map((flag) => flag.kind))]
  return (
    <>
      <NumberedText text={file.text} flags={file.flags} />
      {kinds.map((kind) => (
        <BotShareFlagNote key={kind} kind={kind === 'secret' ? 'secret' : 'warning'}>
          {botShareFlagLabel(kind)}
        </BotShareFlagNote>
      ))}
    </>
  )
}

/** The files of a part, read from what the candidate was built from. */
export function BotSharePartFiles({
  bot,
  candidateId,
  part,
  showNames
}: {
  bot: BotRef
  candidateId: string
  part: string
  showNames: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const ref = useStableBotRef(bot)
  const [files, setFiles] = useState<BotSharePartFile[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [loading, setLoading] = useState(true)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let current = true
    setFiles(null)
    setError(null)
    setLoading(true)
    viewBotSharePart(ref, candidateId, part)
      .then(
        (read) => current && setFiles(read),
        (cause: unknown) => current && setError(cause)
      )
      .finally(() => {
        if (current) {
          setLoading(false)
        }
      })
    return () => {
      current = false
    }
  }, [ref, candidateId, part, attempt])

  if (error) {
    const failure = describeLoadFailure(error, t('emptyState.bots.filesNoun', 'these files'), t, {
      title: t('emptyState.bots.shareFilesLoadFailed', 'Couldn’t load these files')
    })
    return (
      <EmptyState
        size="card"
        kind={failure.kind}
        title={failure.title}
        description={failure.description}
        details={failure.details}
        primaryAction={{
          retry: true,
          busy: loading,
          onClick: () => setAttempt((count) => count + 1)
        }}
      />
    )
  }
  if (!files) {
    return (
      <div
        role="status"
        aria-label={t('emptyState.bots.loadingFiles', 'Loading files')}
        className="space-y-2 py-2"
      >
        <Skeleton className="h-4 w-36" />
        <Skeleton className="h-24 w-full rounded-lg" />
      </div>
    )
  }
  return <BotShareFileList files={files} showNames={showNames} />
}

/** Files shown exactly as written, flagged lines marked; a file's name above it when asked. */
export function BotShareFileList({
  files,
  showNames
}: {
  files: readonly Pick<BotSharePartFile, 'path' | 'text' | 'flags'>[]
  showNames: boolean
}): React.JSX.Element {
  return (
    <div className="space-y-3">
      {files.map((file) => (
        <div key={file.path} className="space-y-1.5">
          {showNames ? (
            <div className="font-mono text-xs text-muted-foreground">{file.path}</div>
          ) : null}
          <FileBody file={file} />
        </div>
      ))}
    </div>
  )
}
