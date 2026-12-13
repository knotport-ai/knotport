import {
  KnotportSignInButton,
  KnotportSignInWaitNotice
} from '@/components/knotport-profiles/KnotportSignInProgress'
import { useMemo } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { SkillSharedLinkRow } from './SkillSharedLinkRow'
import type { OwnedSkillShares } from './use-owned-skill-shares'

function matchesQuery(name: string, query: string): boolean {
  return !query || name.toLocaleLowerCase('en-US').includes(query.toLocaleLowerCase('en-US').trim())
}

export function SkillSharedLinksView({
  query,
  shares: { shares, loading, error, signIn, web, setupMessage, busyShareId, revoke, refresh }
}: {
  query: string
  shares: OwnedSkillShares
}): React.JSX.Element {
  const t = useTranslate()
  const visible = useMemo(
    () => shares.filter((share) => matchesQuery(share.name, query)),
    [query, shares]
  )

  if (setupMessage) {
    return <p className="p-3 text-xs text-muted-foreground">{setupMessage}</p>
  }

  if (web) {
    return (
      <p className="p-3 text-xs text-muted-foreground">
        {t(
          'auto.components.settings.shareSkills.signInWebDescription',
          'Publishing and link management are available in the Knotport desktop app.'
        )}
      </p>
    )
  }

  if (signIn) {
    return (
      <section className="space-y-2 rounded-md border border-border p-3 text-xs">
        <p>
          {t(
            'auto.components.skills.SkillSharedLinksView.signIn',
            'Sign in to manage your shared links.'
          )}
        </p>
        <KnotportSignInButton size="sm" onConnected={refresh}>
          {t('auto.components.settings.shareSkills.signIn', 'Sign in to Knotport')}
        </KnotportSignInButton>
        <KnotportSignInWaitNotice />
      </section>
    )
  }

  if (error) {
    return (
      <div className="space-y-2 rounded-md border border-border p-3 text-xs">
        <p
          className={error.unsupported ? 'text-muted-foreground' : 'text-destructive'}
          role={error.unsupported ? 'status' : 'alert'}
        >
          {error.message}
        </p>
        {error.detail ? (
          <details className="text-muted-foreground">
            <summary className="cursor-pointer">
              {t('auto.components.skills.SkillRow.viewDetails', 'View details')}
            </summary>
            <p className="mt-1 whitespace-pre-wrap break-words">{error.detail}</p>
          </details>
        ) : null}
      </div>
    )
  }

  if (loading && shares.length === 0) {
    return (
      <p className="rounded-md border border-border p-3 text-xs text-muted-foreground">
        {t('auto.components.skills.SkillSharedLinksView.loading', 'Loading shared links…')}
      </p>
    )
  }

  if (shares.length === 0) {
    return (
      <p className="rounded-md border border-border p-3 text-xs text-muted-foreground">
        {t(
          'auto.components.settings.shareSkills.noActiveLinks',
          'No active links. Publish a skill bundle from Skills to create one.'
        )}
      </p>
    )
  }

  if (visible.length === 0) {
    return (
      <p className="rounded-md border border-border p-3 text-xs text-muted-foreground">
        {t('auto.components.skills.SkillSharedLinksView.noMatches', 'No links match this search.')}
      </p>
    )
  }

  return (
    <>
      <p className="pb-2 text-xs text-muted-foreground">
        {t(
          'auto.components.settings.shareSkills.activeLinksDescription',
          'Only people with a link can open it. Unshare a link to block future inspection and installs.'
        )}
      </p>
      <ul className="divide-y divide-border rounded-md border border-border">
        {visible.map((share) => (
          <SkillSharedLinkRow
            key={share.id}
            share={share}
            busy={busyShareId === share.id}
            onRevoke={() => void revoke(share)}
            onDeleted={refresh}
          />
        ))}
      </ul>
    </>
  )
}
