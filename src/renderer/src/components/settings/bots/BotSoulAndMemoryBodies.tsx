// A bot's SOUL.md editor and MEMORY.md panel, read from its home on the computer that runs it.
import { useState } from 'react'
import type { BotRef } from '@/lib/bot-hosts'
import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/skeleton'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { useTranslate } from '@/i18n/use-translate'
import { useBotHostLabel } from '../../bots/use-bot-host-label'
import { BotMemoryPanel } from './BotMemoryPanel'
import { BotSoulEditor } from './BotSoulEditor'
import type { BotHome } from './bot-home-files'
import { type BotHomeFile, useBotHomeFile } from './use-bot-home-file'

function BotHomeFileBody({
  home,
  file,
  name,
  children
}: {
  home: BotHome
  file: BotHomeFile
  name: string
  children: (file: BotHomeFile & { disk: string }) => React.ReactNode
}): React.ReactNode {
  const t = useTranslate()
  const offline = useBotHostOffline(home.bot.hostId)
  const host = useBotHostLabel(home.bot.hostId)
  const [retrying, setRetrying] = useState(false)
  const handleRetry = (): void => {
    setRetrying(true)
    void file.refresh().finally(() => setRetrying(false))
  }
  if (file.disk !== null) {
    return children({ ...file, disk: file.disk })
  }
  if (file.readError && offline && host) {
    // The view already says it can't reach the host; the transport error adds nothing.
    return (
      <EmptyState
        size="row"
        kind="failed"
        title={t('emptyState.settings.cantReachHost', 'Couldn’t reach {{host}}', { host })}
        description={t('bots.settingsView.unreadOffline', '{{file}} opens once {{host}} is back.', {
          file: name,
          host
        })}
        primaryAction={{ retry: true, busy: retrying, onClick: handleRetry }}
      />
    )
  }
  if (file.readError) {
    const failure = describeLoadFailure(file.readError, name, t, {
      title: t('emptyState.settings.fileLoadFailed', 'Couldn’t load {{file}}', { file: name })
    })
    return (
      <EmptyState
        size="row"
        kind={failure.kind}
        title={failure.title}
        description={failure.description}
        details={failure.details}
        primaryAction={{ retry: true, busy: retrying, onClick: handleRetry }}
      />
    )
  }
  return (
    <div
      role="status"
      aria-label={t('bots.settingsView.reading', 'Reading {{file}}…', { file: name })}
      className="space-y-2 py-2"
    >
      <Skeleton className="h-4 w-48" />
      <Skeleton shape="control" className="h-20 w-full" />
    </div>
  )
}

export function BotSoulBody({
  home,
  onOpenAsFile,
  footer
}: {
  home: BotHome
  onOpenAsFile?: () => void
  /** Under the editor, such as Open as file. */
  footer?: React.ReactNode
}): React.ReactNode {
  const t = useTranslate()
  const soul = useBotHomeFile(home, 'SOUL.md')
  return (
    <BotHomeFileBody home={home} file={soul} name="SOUL.md">
      {(file) => (
        <>
          <BotSoulEditor
            file={file}
            label={t('settings.bots.soul', 'Soul')}
            onOpenAsFile={onOpenAsFile}
          />
          {footer}
        </>
      )}
    </BotHomeFileBody>
  )
}

export function BotMemoryBody({
  bot,
  home,
  defaultTab,
  onOpenAsFile,
  children
}: {
  bot: BotRef
  home: BotHome
  defaultTab?: 'facts' | 'history'
  onOpenAsFile?: () => void
  /** After the facts: the topic files. */
  children?: React.ReactNode
}): React.ReactNode {
  const memory = useBotHomeFile(home, 'MEMORY.md')
  return (
    <BotHomeFileBody home={home} file={memory} name="MEMORY.md">
      {(file) => (
        <BotMemoryPanel bot={bot} file={file} defaultTab={defaultTab} onOpenAsFile={onOpenAsFile}>
          {children}
        </BotMemoryPanel>
      )}
    </BotHomeFileBody>
  )
}
