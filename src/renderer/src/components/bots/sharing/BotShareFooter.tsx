import { RefreshCw, Share2 } from 'lucide-react'
import { KnotportSignInWaitNotice } from '@/components/knotport-profiles/KnotportSignInProgress'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/EmptyState'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../../shared/bot-types'
import { KnotportCloudSignInButton } from '../knotport-cloud-sign-in'
import { SettingsInsetGroup } from '../settings-view/BotSettingsRows'
import type { BotShareFlagSpot } from '../../../../../shared/bots/bot-share-flag-spots'
import type { BotShareContext } from './bot-share-pages'
import { BotShareOverview, BotShareOverviewSkeleton } from './BotShareOverview'
import type { BotShareCandidateState } from './use-bot-share-candidate'
import type { BotShareLink, BotShareStart, LinkRead } from './use-bot-share-link'

export const BODY = 'scrollbar-sleek flex min-h-0 flex-col gap-4 overflow-y-auto px-6 pt-6'
export const FOOT = 'mt-5 flex items-center gap-2 border-t border-border px-6 py-4'

export type Phase =
  | { kind: 'idle' }
  | { kind: 'busy' }
  | { kind: 'done'; updated: boolean; copied: boolean }
  | { kind: 'confirmStop' }
  | { kind: 'stopping' }

export function Contents({
  state,
  ctx,
  shared
}: {
  state: BotShareCandidateState
  ctx: BotShareContext | null
  shared: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const failure = state.error
    ? (() => {
        const described = describeLoadFailure(
          state.error,
          t('emptyState.bots.shareNoun', 'the share'),
          t,
          {
            title: t('emptyState.bots.prepareShareFailed', 'Couldn’t prepare the share'),
            preserveTitle: true
          }
        )
        return (
          <SettingsInsetGroup>
            <EmptyState
              size="row"
              kind={described.kind}
              title={described.title}
              description={described.description}
              details={described.details}
              primaryAction={{ retry: true, onClick: state.rebuild }}
            />
          </SettingsInsetGroup>
        )
      })()
    : null
  const rows = ctx ? (
    <>
      {failure}
      <BotShareOverview ctx={ctx} />
    </>
  ) : (
    (failure ?? <BotShareOverviewSkeleton />)
  )
  if (!shared) {
    return rows
  }
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="px-3 text-xs font-medium text-muted-foreground">
        {t('bots.share.nextUpdate', 'Next update')}
      </h3>
      <div className="flex flex-col gap-4">{rows}</div>
      <p className="px-3 text-xs leading-4 text-muted-foreground">
        {t('bots.share.sameLink', 'Goes to the same link. Copies already made stay as they are.')}
      </p>
    </section>
  )
}

export function Footer({
  bot,
  state,
  read,
  link,
  phase,
  error,
  secret,
  upToDate,
  start,
  onPublish,
  onStop,
  setPhase,
  onReload,
  onClose,
  preparationShown = false
}: {
  bot: Bot
  state: BotShareCandidateState
  read: LinkRead
  link: BotShareLink | null
  phase: Phase
  error: { message: string; moved: boolean } | null
  secret: BotShareFlagSpot | null
  upToDate: boolean | null
  start: BotShareStart
  onPublish: () => void
  onStop: () => void
  setPhase: (phase: Phase) => void
  onReload: () => void
  onClose: () => void
  /** The contents above say a failed preparation themselves, so the footer doesn't say it again. */
  preparationShown?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const busy = phase.kind === 'busy'
  const needsSignIn = read.kind === 'signIn'
  const foot = cn(FOOT, needsSignIn && 'flex-wrap')
  const signInNotice = needsSignIn && (
    <KnotportSignInWaitNotice
      className="basis-full"
      cancelLabel={t('bots.share.cancelSignIn', 'Cancel sign-in')}
    />
  )
  if (phase.kind === 'confirmStop' || phase.kind === 'stopping') {
    return (
      <div className={foot}>
        {signInNotice}
        <span
          className={cn(
            'min-w-0 flex-1 text-xs leading-4',
            error ? 'text-destructive' : 'text-muted-foreground'
          )}
        >
          {error ? (
            error.message
          ) : (
            <>
              <span className="font-medium text-foreground">
                {t('bots.share.stopTitle', 'Stop sharing {{name}}?', { name: bot.name })}
              </span>{' '}
              {t('bots.share.stopDescription', 'The link stops working.')}
            </>
          )}
        </span>
        <Button
          type="button"
          variant="outline"
          disabled={phase.kind === 'stopping'}
          onClick={() => (start === 'stop' ? onClose() : setPhase({ kind: 'idle' }))}
        >
          {t('bots.share.cancel', 'Cancel')}
        </Button>
        {needsSignIn ? (
          <KnotportCloudSignInButton onSignedIn={onReload} />
        ) : (
          <Button
            type="button"
            variant="destructive"
            disabled={!link}
            busy={phase.kind === 'stopping'}
            onClick={onStop}
          >
            {t('bots.share.stopSharing', 'Stop sharing')}
          </Button>
        )}
      </div>
    )
  }
  if (phase.kind === 'done') {
    return (
      <div className={FOOT}>
        <span className="flex-1" />
        <Button type="button" autoFocus onClick={onClose}>
          {t('bots.share.done', 'Done')}
        </Button>
      </div>
    )
  }
  const { candidate } = state
  const message = secret ? (
    <span className="min-w-0 flex-1 text-xs leading-4 text-destructive">
      {t('bots.share.removeSecret', 'Remove the secret to publish')}
    </span>
  ) : error || (state.error && !preparationShown) ? (
    <span className="min-w-0 flex-1 text-xs leading-4 text-destructive" role="alert">
      {error?.message ?? state.error}
    </span>
  ) : (
    // Its whole width or a line of its own: the hint never cuts off beside the buttons.
    <span className="min-w-0 grow basis-[max-content] text-xs leading-4 text-muted-foreground">
      {link || read.kind === 'loading'
        ? null
        : t('bots.share.description', 'Anyone with the link can make a copy.')}
    </span>
  )
  const off = !candidate || candidate.blocked || !state.committed || busy
  let second: React.ReactNode
  let primary: React.ReactNode
  if (read.kind === 'loading') {
    second = (
      <Button type="button" variant="outline" onClick={onClose}>
        {t('bots.share.cancel', 'Cancel')}
      </Button>
    )
    primary = <Button type="button" disabled className="w-32" aria-hidden />
  } else if (link) {
    if (error?.moved) {
      primary = (
        <Button type="button" onClick={onReload}>
          <RefreshCw />
          {t('bots.share.reload', 'Reload')}
        </Button>
      )
    } else if (upToDate) {
      second = (
        <Button type="button" variant="outline" disabled>
          <RefreshCw />
          {t('bots.share.updateLink', 'Update link')}
        </Button>
      )
      primary = (
        <Button type="button" onClick={onClose}>
          {t('bots.share.done', 'Done')}
        </Button>
      )
    } else {
      second = (
        <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
          {t('bots.share.done', 'Done')}
        </Button>
      )
      primary = (
        <Button
          type="button"
          disabled={off}
          onClick={onPublish}
          busy={busy}
          busyLabel={t('bots.share.updating', 'Updating…')}
        >
          <RefreshCw />
          {t('bots.share.updateLink', 'Update link')}
        </Button>
      )
    }
  } else {
    second = (
      <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
        {t('bots.share.cancel', 'Cancel')}
      </Button>
    )
    primary = needsSignIn ? (
      <KnotportCloudSignInButton disabled={busy} onSignedIn={onReload}>
        <Share2 />
        {t('bots.share.signInToPublish', 'Sign in to publish')}
      </KnotportCloudSignInButton>
    ) : (
      <Button
        type="button"
        disabled={off || read.kind !== 'read'}
        onClick={onPublish}
        busy={busy}
        busyLabel={t('bots.share.publishing', 'Publishing…')}
      >
        <Share2 />
        {t('bots.share.publishLink', 'Publish link')}
      </Button>
    )
  }
  return (
    <div className={cn(FOOT, 'flex-wrap')}>
      {signInNotice}
      {link && !error ? (
        <Button
          type="button"
          variant="ghost-destructive"
          className="-ml-2.5"
          disabled={busy}
          onClick={() => setPhase({ kind: 'confirmStop' })}
        >
          {t('bots.share.stopSharing', 'Stop sharing')}
        </Button>
      ) : null}
      {message}
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {second}
        {primary}
      </div>
    </div>
  )
}
