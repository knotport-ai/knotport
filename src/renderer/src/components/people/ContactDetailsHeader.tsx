import { Check, Copy, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { OnlinePresenceDot, PersonAvatar } from './PersonAvatar'
import { contactDisplayName, type ContactView } from './people-view-model'
import { offlinePresenceLine, presenceLine } from './presence-line'

function formatConnectedSince(timestamp: number, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale, { month: 'short', year: 'numeric' }).format(
      new Date(timestamp)
    )
  } catch {
    return new Date(timestamp).toISOString().slice(0, 7)
  }
}

export function ContactDetailsHeader({
  contact,
  now,
  copiedId,
  onCopyId,
  onClose
}: {
  contact: ContactView
  now: number
  copiedId: boolean
  onCopyId: () => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const displayName = contactDisplayName(contact)
  const hasDistinctRemark = Boolean(contact.remark && contact.remark.trim() !== contact.name.trim())
  const online = contact.presence.kind === 'online'
  const presence = presenceLine(contact.presence, now, locale, t)
  const presenceStatusText = online
    ? presence?.text
    : offlinePresenceLine(contact.presence, now, locale, t)
  const connectedLabel = contact.connectedAt
    ? t('people.details.contactsSince', 'Contacts since {{date}}', {
        date: formatConnectedSince(contact.connectedAt, locale)
      })
    : null
  const metaParts = [presenceStatusText, connectedLabel].filter(Boolean)
  const inlineAccountInMeta = !contact.handle && hasDistinctRemark && metaParts.length > 0
  const showStandaloneAccountLine = !contact.handle && hasDistinctRemark && metaParts.length === 0

  return (
    <div data-contact-details-header="" className="flex items-start gap-2.5 px-3.5 pt-3 pb-2.5">
      <PersonAvatar
        face={contact.face}
        name={contact.name}
        className="mt-0.5 size-10 shrink-0 rounded-[7px] text-sm"
      />

      <div data-contact-header-lines="" className="min-w-0 flex-1">
        <div className="flex h-5 min-w-0 items-center gap-1.5">
          <span className="min-w-0 truncate text-[13px] font-semibold leading-5 text-foreground">
            {displayName}
          </span>
          <OnlinePresenceDot online={online} tooltip />
        </div>
        {contact.handle ? (
          <div
            data-contact-header-handle-row=""
            className="mt-0.5 flex h-4 items-center gap-1 text-2xs leading-4 text-muted-foreground"
          >
            {hasDistinctRemark ? (
              <>
                <span
                  data-contact-account-name=""
                  title={contact.name}
                  className="min-w-0 truncate"
                >
                  {contact.name}
                </span>
                <span aria-hidden="true" className="shrink-0">
                  ·
                </span>
              </>
            ) : null}
            <span className="min-w-0 truncate font-mono select-text">{contact.handle}</span>
            <button
              type="button"
              aria-label={t('people.card.copyId', 'Copy Knotport ID')}
              onClick={onCopyId}
              className="inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              {copiedId ? (
                <Check className="size-3 text-status-success" />
              ) : (
                <Copy className="size-3" />
              )}
            </button>
          </div>
        ) : null}
        {metaParts.length > 0 ? (
          <div
            data-contact-header-meta-row=""
            className="mt-0.5 flex h-4 items-center gap-1 text-2xs leading-4 text-muted-foreground"
          >
            {inlineAccountInMeta ? (
              <>
                <span
                  data-contact-account-name=""
                  title={contact.name}
                  className="min-w-0 truncate"
                >
                  {contact.name}
                </span>
                <span aria-hidden="true" className="shrink-0">
                  ·
                </span>
              </>
            ) : null}
            <span className="min-w-0 truncate">{metaParts.join(' · ')}</span>
          </div>
        ) : null}
        {showStandaloneAccountLine ? (
          <div
            data-contact-account-name=""
            title={contact.name}
            className="mt-0.5 h-4 truncate text-2xs leading-4 text-muted-foreground"
          >
            {contact.name}
          </div>
        ) : null}
      </div>

      <Button
        type="button"
        variant="ghost-muted"
        size="icon-xs"
        aria-label={t('people.details.close', 'Close')}
        onClick={onClose}
        className="-mt-0.5 -mr-1 shrink-0"
      >
        <X className="size-3.5" />
      </Button>
    </div>
  )
}
