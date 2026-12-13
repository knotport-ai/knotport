import { Bot, Folder, MailOpen, Plus, Search, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import type { SpaceInvite, SpaceSummary } from './shared-spaces-model'
import { expiryShortLabel, roleLabel } from './shared-spaces-labels'
import { SpaceEmptyLine, SpaceIconTile, SpaceRow } from './space-rows'

export type SharedSelection = { kind: 'space'; spaceId: string } | { kind: 'shares' } | null

function matches(query: string, ...values: (string | null | undefined)[]): boolean {
  const needle = query.trim().toLocaleLowerCase()
  return needle === '' || values.some((value) => value?.toLocaleLowerCase().includes(needle))
}

function spaceDetail(space: SpaceSummary, t: ReturnType<typeof useTranslate>): string {
  const parts: string[] = [
    space.kind === 'direct'
      ? t('sharedSpaces.kind.directShort', 'Direct')
      : roleLabel(space.role, t)
  ]
  if (space.role === 'guest') {
    parts.push(t('sharedSpaces.viewOnly', 'View only'))
  }
  return parts.join(' · ')
}

export function SharedSpacesSidebar({
  spaces,
  invites,
  selection,
  query,
  onQueryChange,
  onSelectSpace,
  onReviewInvite,
  onCreateSpace,
  onSelectShares,
  canCreate
}: {
  spaces: readonly SpaceSummary[]
  invites: readonly SpaceInvite[]
  selection: SharedSelection
  query: string
  onQueryChange: (query: string) => void
  onSelectSpace: (spaceId: string) => void
  onReviewInvite: (invite: SpaceInvite) => void
  onCreateSpace: () => void
  /** Present when the server offers scoped bot and folder shares. */
  onSelectShares?: () => void
  canCreate: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const shownInvites = invites.filter((invite) =>
    matches(query, invite.title, invite.inviter.displayName)
  )
  const shownSpaces = spaces.filter((space) => matches(query, space.title, space.description))

  return (
    <nav
      aria-label={t('sharedSpaces.listLabel', 'Shared with me')}
      className="flex w-72 shrink-0 flex-col gap-4 overflow-y-auto bg-settings-surface-subtle px-3 py-3 scrollbar-sleek @max-3xl:w-60"
    >
      <div className="relative">
        <Search
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          value={query}
          data-rail-page-focus-target=""
          aria-label={t('sharedSpaces.search', 'Search shared items')}
          placeholder={t('sharedSpaces.searchPlaceholder', 'Search shared items…')}
          density="compact"
          inset="leadingIcon"
          onChange={(event) => onQueryChange(event.target.value)}
        />
      </div>

      {shownInvites.length > 0 ? (
        <section aria-labelledby="shared-spaces-invites" className="flex flex-col gap-0.5">
          <h2
            id="shared-spaces-invites"
            className="px-2 pb-1 text-settings-caption font-semibold text-muted-foreground"
          >
            {t('sharedSpaces.invitations', 'Invitations')}
          </h2>
          {shownInvites.map((invite) => (
            <SpaceRow
              key={invite.inviteId}
              leading={
                <SpaceIconTile>
                  <MailOpen />
                </SpaceIconTile>
              }
              title={invite.title}
              detail={t('sharedSpaces.inviteFrom', 'From {{name}} · {{expiry}}', {
                name: invite.inviter.displayName ?? t('sharedSpaces.someone', 'Someone'),
                expiry: expiryShortLabel(invite.expiresAt, t)
              })}
              onSelect={() => onReviewInvite(invite)}
            />
          ))}
        </section>
      ) : null}

      <section aria-labelledby="shared-spaces-spaces" className="flex flex-col gap-0.5">
        <h2
          id="shared-spaces-spaces"
          className="px-2 pb-1 text-settings-caption font-semibold text-muted-foreground"
        >
          {t('sharedSpaces.spaces', 'Spaces')}
        </h2>
        {shownSpaces.map((space) => (
          <SpaceRow
            key={space.spaceId}
            selected={selection?.kind === 'space' && selection.spaceId === space.spaceId}
            leading={
              <SpaceIconTile className="bg-background">
                {space.kind === 'direct' ? <Users /> : <Folder />}
              </SpaceIconTile>
            }
            title={space.title}
            detail={spaceDetail(space, t)}
            onSelect={() => onSelectSpace(space.spaceId)}
          />
        ))}
        {shownSpaces.length === 0 ? (
          <SpaceEmptyLine>
            {query.trim()
              ? t('sharedSpaces.noMatches', 'No shared items match.')
              : t('sharedSpaces.noSpaces', 'Spaces you create or join appear here.')}
          </SpaceEmptyLine>
        ) : null}
        {canCreate ? (
          <Button
            type="button"
            variant="ghost-muted"
            size="toolbar"
            className="mt-1 justify-start self-start"
            onClick={onCreateSpace}
          >
            <Plus aria-hidden />
            {t('sharedSpaces.createSpace', 'Create space')}
          </Button>
        ) : null}
      </section>

      {onSelectShares ? (
        <section aria-labelledby="shared-spaces-shares" className="flex flex-col gap-0.5">
          <h2
            id="shared-spaces-shares"
            className="px-2 pb-1 text-settings-caption font-semibold text-muted-foreground"
          >
            {t('sharedSpaces.botsAndFolders', 'Bots and folders')}
          </h2>
          <SpaceRow
            selected={selection?.kind === 'shares'}
            leading={
              <SpaceIconTile className="bg-background">
                <Bot />
              </SpaceIconTile>
            }
            title={t('sharedSpaces.sharesTitle', 'Shared bots and folders')}
            detail={t('sharedSpaces.sharesDetail', 'Offers, grants and published outputs')}
            onSelect={onSelectShares}
          />
        </section>
      ) : null}
    </nav>
  )
}
