// Content vs Service switcher, subtype selector, Service delivery interface pills, and privacy note.
import { Check, Lock } from 'lucide-react'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  CONTENT_SUBTYPES,
  PUBLISH_CATEGORIES,
  SERVICE_DELIVERY_INTERFACES,
  SERVICE_SUBTYPES,
  type PublishCategory,
  type PublishSubtype,
  type ServiceDeliveryInterface
} from '../../../../shared/ucp/publish-taxonomy'
import {
  getDeliveryInterfaceLabel,
  getPublishCategoryLabel,
  getPublishSubtypeLabel
} from './ucp-format'

export function PublishCategorySwitcher({
  value,
  onChange,
  disabled = false
}: {
  value: PublishCategory
  onChange: (next: PublishCategory) => void
  disabled?: boolean
}): React.JSX.Element {
  const t = useTranslate()

  return (
    <div
      role="group"
      aria-label={t('ucp.publish.categoryHeading', 'Publish category')}
      data-publish-category-switcher=""
      className="grid grid-cols-2 gap-0.5 rounded-lg border border-modal-tonal-hairline bg-modal-tonal-surface p-0.5"
    >
      {PUBLISH_CATEGORIES.map((category) => {
        const active = value === category
        return (
          <button
            key={category}
            type="button"
            disabled={disabled}
            aria-pressed={active}
            data-publish-category-pill={category}
            onClick={() => onChange(category)}
            className={cn(
              'h-7 rounded-md px-2.5 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60',
              active
                ? 'bg-modal-tonal-surface-active text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {getPublishCategoryLabel(category, t)}
          </button>
        )
      })}
    </div>
  )
}

export function PublishSubtypeSelector({
  category,
  value,
  onChange,
  disabled = false
}: {
  category: PublishCategory
  value: PublishSubtype
  onChange: (next: PublishSubtype) => void
  disabled?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const options: readonly PublishSubtype[] =
    category === 'content' ? CONTENT_SUBTYPES : SERVICE_SUBTYPES

  return (
    <div className="flex flex-col gap-1.5">
      <Label variant="dialog-field">
        {category === 'content'
          ? t('ucp.publish.contentTypeHeading', 'Content type')
          : t('ucp.publish.serviceTypeHeading', 'Service type')}
      </Label>
      <div
        role="group"
        aria-label={
          category === 'content'
            ? t('ucp.publish.contentTypeHeading', 'Content type')
            : t('ucp.publish.serviceTypeHeading', 'Service type')
        }
        data-publish-subtype-selector=""
        className="flex flex-wrap gap-1.5"
      >
        {options.map((subtype) => {
          const active = value === subtype
          return (
            <button
              key={subtype}
              type="button"
              disabled={disabled}
              aria-pressed={active}
              data-publish-subtype-pill={subtype}
              onClick={() => onChange(subtype)}
              className={cn(
                'h-7 rounded-md border px-2.5 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60',
                active
                  ? 'border-modal-tonal-hairline bg-modal-tonal-surface-active text-foreground'
                  : 'border-modal-tonal-hairline bg-modal-tonal-surface text-muted-foreground hover:bg-modal-tonal-surface-hover hover:text-foreground'
              )}
            >
              {getPublishSubtypeLabel(subtype, t)}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function ServiceDeliveryInterfacesSection({
  value,
  onToggle
}: {
  value: readonly ServiceDeliveryInterface[]
  onToggle: (iface: ServiceDeliveryInterface) => void
}): React.JSX.Element {
  const t = useTranslate()

  return (
    <div className="flex flex-col gap-1.5" data-delivery-interfaces-section="">
      <Label variant="dialog-field">
        {t('ucp.publish.deliveryInterfaces.heading', 'Delivery interfaces')}
      </Label>
      <div
        role="group"
        aria-label={t('ucp.publish.deliveryInterfaces.heading', 'Delivery interfaces')}
        className="flex flex-wrap gap-1.5"
      >
        {SERVICE_DELIVERY_INTERFACES.map((iface) => {
          const active = value.includes(iface)
          const isLastEnabled = active && value.length <= 1
          return (
            <button
              key={iface}
              type="button"
              aria-pressed={active}
              aria-disabled={isLastEnabled || undefined}
              data-delivery-interface-pill={iface}
              onClick={() => onToggle(iface)}
              className={cn(
                'inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                active
                  ? 'border-modal-tonal-hairline bg-modal-tonal-surface-active text-foreground'
                  : 'border-modal-tonal-hairline bg-modal-tonal-surface text-muted-foreground hover:bg-modal-tonal-surface-hover hover:text-foreground'
              )}
            >
              {active ? <Check className="size-3 shrink-0" aria-hidden /> : null}
              <span>{getDeliveryInterfaceLabel(iface, t)}</span>
            </button>
          )
        })}
      </div>
      <p className="text-2xs leading-snug text-muted-foreground">
        {t(
          'ucp.publish.deliveryInterfaces.hint',
          'Choose how people and agents connect to this service. At least one interface must stay enabled.'
        )}
      </p>
    </div>
  )
}

export function PrivateBackingDataNote(): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      data-private-backing-note=""
      className="flex items-start gap-1.5 rounded-md border border-border bg-muted/35 px-2.5 py-1.5 text-2xs leading-snug text-muted-foreground"
    >
      <Lock className="mt-0.5 size-3 shrink-0 text-foreground" aria-hidden />
      <span>
        {t(
          'ucp.publish.privateBackingDataNote',
          'Local files stay private on your device; callers only access this service via its enabled interfaces.'
        )}
      </span>
    </div>
  )
}
