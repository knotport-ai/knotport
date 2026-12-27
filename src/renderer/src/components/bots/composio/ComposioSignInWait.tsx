import React, { useEffect, useState } from 'react'
import { EmptyState } from '@/components/ui/EmptyState'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import { BotAppLogo } from '../apps/BotAppRow'
import { BotAppBrowserWait } from '../apps/BotAppStepParts'
import { openComposioPage, useComposioBot } from './composio-client'

/**
 * A Composio app's sign-in, waited for in Add to <bot>. The host drops its wait when the sign-in
 * ends: connected hands over to the new row; ended without a sign-in (denied, failed, or past
 * the host's time limit) shows why and offers Try again, or Change key when the key lacks a permission.
 * Mounted once per attempt.
 */
export function ComposioSignInWait({
  bot,
  app,
  connectError,
  onDone,
  onRetry,
  onChangeKey,
  onClose
}: {
  bot: Bot
  app: { slug: string; name: string; logo?: string | null }
  /** Connect itself failed, before any browser trip. */
  connectError: string | null
  onDone: () => void
  onRetry: () => void
  /** Set when connect failed for a permission the key lacks, which another try can't fix. */
  onChangeKey?: () => void
  /** Leaves the sign-in running in the browser. */
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const view = useComposioBot(bot)
  const pending = (view.connections?.pending ?? []).find((entry) => entry.app === app.slug)
  const waiting = pending !== undefined
  const connected =
    !waiting &&
    (view.connections?.connections ?? []).some(
      (entry) => entry.app === app.slug && entry.status === 'active'
    )
  // The wait only counts as ended once the host was seen holding it.
  const [seenWaiting, setSeenWaiting] = useState(false)
  if (waiting && !seenWaiting) {
    setSeenWaiting(true)
  }
  const failed = connectError !== null || (seenWaiting && !waiting && !connected)
  // The host says when the browser sign-in finishes; the dialog then hands over to the new row.
  useEffect(() => {
    if (connected && seenWaiting) {
      onDone()
    }
  }, [connected, seenWaiting, onDone])
  const logo = <BotAppLogo slug={app.slug} logo={app.logo} size="lg" />
  if (failed) {
    const title = onChangeKey
      ? t('bots.apps.couldNotConnect', 'Couldn’t connect {{app}}', { app: app.name })
      : t('bots.apps.couldNotSignIn', 'Couldn’t sign in to {{app}}', { app: app.name })
    const described = connectError
      ? describeLoadFailure(connectError, app.name, t, {
          title,
          preserveTitle: true,
          genericDescription: t(
            'bots.composio.signInEnded',
            'The sign-in was turned down, failed, or took too long.'
          )
        })
      : null
    return (
      <EmptyState
        size="page"
        kind={described?.kind ?? 'failed'}
        picture={logo}
        title={title}
        description={
          described?.description ??
          t('bots.composio.signInEnded', 'The sign-in was turned down, failed, or took too long.')
        }
        details={described?.details ?? null}
        primaryAction={
          onChangeKey
            ? {
                label: t('bots.composio.key.changeKey', 'Change key'),
                onClick: onChangeKey
              }
            : {
                retry: true,
                tone: 'secondary',
                onClick: onRetry
              }
        }
        secondaryAction={{
          label: t('bots.apps.close', 'Close'),
          tone: 'ghost',
          onClick: onClose
        }}
      />
    )
  }
  return (
    <BotAppBrowserWait
      logo={logo}
      line={t('bots.composio.signInOnComposio', 'Sign in to {{app}} on Composio’s page.', {
        app: app.name
      })}
      onClose={onClose}
      onOpenAgain={pending ? () => openComposioPage(pending.url) : undefined}
    />
  )
}
