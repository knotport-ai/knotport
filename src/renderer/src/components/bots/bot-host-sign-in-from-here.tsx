// Whether Sign in on <server> can start from this window, and what a server shows where it can't.
import React from 'react'
import { EmptyState } from '@/components/ui/EmptyState'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import {
  refreshBotHostKnotportAccount,
  useBotHostKnotportAccount,
  useBotHostKnotportAccountSettled
} from '@/lib/bot-host-knotport-account'
import { useBotHostHas, useBotHostVerified } from '@/lib/bot-host-status'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { KNOTPORT_ACCOUNT_APPROVE_IN_BROWSER_RUNTIME_CAPABILITY } from '../../../../shared/knotport-account-runtime-capabilities'

/**
 * Whether Sign in on <server> can start here: 'start' only for a verified server that takes an
 * approve-in-browser sign-in; 'update' for a verified older one, whose sign-in waits on a pasted code
 * this window can't give; null while its status isn't verified, or where a sign-in can't work.
 */
export type BotHostSignInFromHere =
  | 'start'
  | 'update'
  | 'unconfigured'
  | 'unread'
  | { cantSave: string }
  | null

export function useBotHostSignInFromHere(hostId: ExecutionHostId): BotHostSignInFromHere {
  const verified = useBotHostVerified(hostId)
  const approves = useBotHostHas(hostId, KNOTPORT_ACCOUNT_APPROVE_IN_BROWSER_RUNTIME_CAPABILITY)
  const account = useBotHostKnotportAccount(hostId)
  const settled = useBotHostKnotportAccountSettled(hostId)
  if (!verified) {
    return null
  }
  if (!approves) {
    return 'update'
  }
  // Only a read account says a sign-in can work: a build without one, or a server that can't save
  // one, would only fail, and an unread or failed read proves nothing.
  if (!account) {
    return settled ? 'unread' : null
  }
  if (account.state === 'unconfigured') {
    return 'unconfigured'
  }
  if (account.state !== 'signed-in' && account.storage.kind === 'refused') {
    return { cantSave: account.storage.reason }
  }
  return 'start'
}

/** What a server shows where Sign in on <server> can't start, with how to get there; null for nothing. */
export function BotHostSignInBlocked({
  hostId,
  host,
  why
}: {
  hostId: ExecutionHostId
  host: string
  why: Exclude<BotHostSignInFromHere, 'start' | null>
}): React.JSX.Element {
  const t = useTranslate()
  if (why === 'update') {
    return <p>{signInUpdateFirst(host)}</p>
  }
  if (why === 'unconfigured') {
    return (
      <p>
        {t(
          'bots.host.signIn.unconfigured',
          'Knotport on {{host}} was built without Knotport Cloud sign-in. Install Knotport’s release build there to sign it in.',
          { host }
        )}
      </p>
    )
  }
  if (why === 'unread') {
    return (
      <EmptyState
        size="card"
        kind="failed"
        title={t(
          'emptyState.bots.hostSignInLoadFailed',
          'Couldn’t load {{host}}’s Knotport sign-in',
          {
            host
          }
        )}
        primaryAction={{
          retry: true,
          onClick: () => void refreshBotHostKnotportAccount(hostId)
        }}
      />
    )
  }
  const failure = describeLoadFailure(why.cantSave, host, t, {
    title: t('emptyState.bots.hostSignInLoadFailed', 'Couldn’t load {{host}}’s Knotport sign-in', {
      host
    }),
    preserveTitle: true,
    genericDescription: t(
      'bots.host.notice.cantSaveNext',
      'Unlock or set up a keychain on {{host}} and restart Knotport there, then sign it in here.',
      { host }
    )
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
        onClick: () => void refreshBotHostKnotportAccount(hostId)
      }}
    />
  )
}

/** What an older server shows where Sign in on <server> would be. */
export function signInUpdateFirst(host: string): string {
  return translate(
    'bots.host.signIn.updateFirst',
    'Update Knotport on {{host}}, then sign it in from here.',
    { host }
  )
}
