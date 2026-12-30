// Compact sub-sections for PublishResourceDialog: live address chip, visibility select,
// identity fields, and local source picker.
import {
  FileText,
  FolderOpen,
  Globe,
  Link2,
  Lock,
  ShieldCheck,
  Users,
  UsersRound
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { SmartTruncate } from '@/components/ui/smart-truncate'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { PublishCategory, PublishSubtype } from '../../../../shared/ucp/publish-taxonomy'
import type { VisibilityLevel } from '../../../../shared/ucp/ucp-wire'
import { getPublishSubtypeShortLabel } from './ucp-format'
import { PrivateBackingDataNote } from './PublishTaxonomyControls'

export { AddressPreviewBox, PublishResourceIdentityFields } from './PublishResourceIdentitySection'

export const VISIBILITY_OPTIONS: readonly VisibilityLevel[] = [
  'private',
  'unlisted_link',
  'contacts',
  'group',
  'public_discoverable'
]

function isVisibilityLevel(value: string): value is VisibilityLevel {
  return VISIBILITY_OPTIONS.some((option) => option === value)
}

function visibilityMeta(
  level: VisibilityLevel,
  t: Translate
): { label: string; description: string } {
  switch (level) {
    case 'private':
      return {
        label: t('ucp.publish.visibility.private.label', 'Private'),
        description: t(
          'ucp.publish.visibility.private.desc',
          'Only you and your assigned Bots can access this resource.'
        )
      }
    case 'unlisted_link':
      return {
        label: t('ucp.publish.visibility.unlisted.label', 'Unlisted link'),
        description: t(
          'ucp.publish.visibility.unlisted.desc',
          'Accessible only with the secret link token; excluded from public search.'
        )
      }
    case 'contacts':
      return {
        label: t('ucp.publish.visibility.contacts.label', 'Contacts only'),
        description: t(
          'ucp.publish.visibility.contacts.desc',
          'Visible to your accepted Knotport contacts and their Bots.'
        )
      }
    case 'group':
      return {
        label: t('ucp.publish.visibility.group.label', 'Group only'),
        description: t(
          'ucp.publish.visibility.group.desc',
          'Restricted to members and Bots inside this group.'
        )
      }
    case 'public_discoverable':
      return {
        label: t('ucp.publish.visibility.public.label', 'Public & discoverable'),
        description: t(
          'ucp.publish.visibility.public.desc',
          'Listed in Knotport Network for public browsing.'
        )
      }
  }
}

function VisibilityIcon({ level }: { level: VisibilityLevel }): React.JSX.Element {
  switch (level) {
    case 'private':
      return <Lock className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
    case 'unlisted_link':
      return <Link2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
    case 'contacts':
      return <Users className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
    case 'group':
      return <UsersRound className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
    case 'public_discoverable':
      return <Globe className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
  }
}

export function FileShareSourcePill({
  localPath,
  publishSubtype,
  showPrivateBackingNote = false,
  onBrowse
}: {
  localPath: string
  publishSubtype: PublishSubtype
  showPrivateBackingNote?: boolean
  onBrowse?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const normalized = localPath.trim().replace(/[\\/]+$/, '')
  const fileName = normalized.split(/[\\/]/).at(-1) || localPath

  return (
    <div className="flex flex-col gap-1.5">
      <div
        data-ucp-source-pill=""
        title={localPath}
        className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/40 px-2.5 py-1.5"
      >
        <div className="flex min-w-0 items-center gap-2">
          <FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <div className="min-w-0">
            <SmartTruncate
              mode="path"
              text={fileName}
              className="text-xs font-medium text-foreground"
            />
            <SmartTruncate
              mode="path"
              text={localPath}
              className="font-mono text-2xs text-muted-foreground"
            />
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="rounded border border-border bg-background px-1.5 py-0.5 text-2xs font-medium text-muted-foreground">
            {getPublishSubtypeShortLabel(publishSubtype, t)}
          </span>
          {onBrowse ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              data-ucp-browse-local=""
              onClick={onBrowse}
            >
              {t('ucp.publish.browseLocal', 'Browse…')}
            </Button>
          ) : null}
        </div>
      </div>
      {showPrivateBackingNote ? <PrivateBackingDataNote /> : null}
    </div>
  )
}

export function LocalSourcePickerField({
  publishCategory,
  value,
  onChange,
  onBrowse,
  onBrowseFolder,
  picking = false,
  showPrivateBackingNote = false
}: {
  publishCategory: PublishCategory
  value: string
  onChange: (next: string) => void
  onBrowse?: () => void
  onBrowseFolder?: () => void
  picking?: boolean
  showPrivateBackingNote?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor="ucp-local-binding" variant="dialog-field">
        {publishCategory === 'service'
          ? t(
              'ucp.publish.serviceLocalPathLabel',
              'Local source or private backing data (optional)'
            )
          : t('ucp.publish.localPathLabel', 'Local file or folder (optional)')}
      </Label>
      <div className="flex items-center gap-1.5">
        <Input
          id="ucp-local-binding"
          variant="code"
          density="compact"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={
            publishCategory === 'service'
              ? t(
                  'ucp.publish.serviceLocalPathPlaceholder',
                  '/path/to/store.sqlite, SKILL.md, or folder'
                )
              : t('ucp.publish.localPathPlaceholder', '/path/to/index.html, notes.md, or folder')
          }
          className="min-w-0 flex-1"
        />
        {onBrowse ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-ucp-browse-local=""
            disabled={picking}
            onClick={onBrowse}
          >
            <FolderOpen className="size-3.5" aria-hidden />
            {t('ucp.publish.browseLocal', 'Browse…')}
          </Button>
        ) : null}
        {onBrowseFolder ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-ucp-browse-folder=""
            disabled={picking}
            onClick={onBrowseFolder}
          >
            {t('ucp.publish.browseFolder', 'Folder…')}
          </Button>
        ) : null}
      </div>
      {showPrivateBackingNote ? <PrivateBackingDataNote /> : null}
    </div>
  )
}

export function VisibilityPickerSection({
  value,
  onChange,
  publishCategory = 'content',
  lanOnly = false,
  onSignIn
}: {
  value: VisibilityLevel
  onChange: (next: VisibilityLevel) => void
  publishCategory?: PublishCategory
  lanOnly?: boolean
  onSignIn?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const activeMeta = visibilityMeta(value, t)

  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor="ucp-visibility" variant="dialog-field">
        {t('ucp.publish.visibility.heading', 'Visibility')}
      </Label>
      <Select
        value={lanOnly ? 'private' : value}
        onValueChange={(next) => {
          if (isVisibilityLevel(next) && (!lanOnly || next === 'private')) {
            onChange(next)
          }
        }}
      >
        <SelectTrigger id="ucp-visibility" size="sm" data-visibility-select="">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {VISIBILITY_OPTIONS.map((option) => {
            const meta = visibilityMeta(option, t)
            const requiresSignIn = lanOnly && option !== 'private'
            return (
              <SelectItem
                key={option}
                value={option}
                disabled={requiresSignIn}
                data-visibility-option={option}
              >
                <span className="flex items-center gap-2">
                  <VisibilityIcon level={option} />
                  <span>
                    {lanOnly && option === 'private'
                      ? t('ucp.publish.visibility.privateLanLabel', 'Local & LAN only')
                      : meta.label}
                  </span>
                </span>
              </SelectItem>
            )
          })}
        </SelectContent>
      </Select>
      <p className="text-2xs leading-snug text-muted-foreground">
        {lanOnly
          ? t(
              'ucp.publish.visibility.lanOnlyDesc',
              'Shared on your local node and LAN only. Sign in to publish to contacts, groups, or the public Knotport Network.'
            )
          : activeMeta.description}
      </p>
      {lanOnly && onSignIn ? (
        <div
          data-ucp-sign-in-note=""
          className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/35 px-2.5 py-1.5 text-2xs text-muted-foreground"
        >
          <span>
            {t('ucp.publish.signInForNetwork', 'Sign in to Knotport to publish outside your LAN.')}
          </span>
          <Button type="button" size="xs" variant="secondary" onClick={onSignIn}>
            {t('ucp.publish.signInAction', 'Sign in')}
          </Button>
        </div>
      ) : null}
      {value === 'public_discoverable' && publishCategory === 'service' ? (
        <div
          data-ucp-public-note=""
          className="flex items-start gap-1.5 rounded-md border border-border bg-muted/35 px-2.5 py-1.5 text-2xs leading-snug text-muted-foreground"
        >
          <ShieldCheck className="mt-0.5 size-3 shrink-0 text-foreground" aria-hidden />
          <span>
            {t(
              'ucp.publish.visibility.publicAuthNote',
              'Public browsing is open to anyone, while negotiation and checkout still require Knotport sign-in or a verified partner platform.'
            )}
          </span>
        </div>
      ) : null}
    </div>
  )
}
