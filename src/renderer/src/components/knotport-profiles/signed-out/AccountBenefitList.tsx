import { Globe, Smartphone, Users } from '@/components/icons/motion-line-icons'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

/** What a Knotport account adds to a desktop whose local bots already work without one. */
export function AccountBenefitList({
  size = 'compact',
  className
}: {
  /** `compact` for the sidebar card, `regular` for Settings. */
  size?: 'compact' | 'regular'
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  const benefits = [
    {
      key: 'people',
      Icon: Users,
      title: t('accountInvite.benefits.peopleTitle', 'People & groups'),
      description: t(
        'accountInvite.benefits.peopleDescription',
        'Chat with teammates and their bots'
      )
    },
    {
      key: 'phone',
      Icon: Smartphone,
      title: t('accountInvite.benefits.phoneTitle', 'Your phone, anywhere'),
      description: t(
        'accountInvite.benefits.phoneDescription',
        'Approve and message bots on the go'
      )
    },
    {
      key: 'network',
      Icon: Globe,
      title: t('accountInvite.benefits.networkTitle', 'Knotport Network'),
      description: t('accountInvite.benefits.networkDescription', 'Publish and find AI-built tools')
    }
  ]
  const compact = size === 'compact'
  return (
    <ul className={cn('flex flex-col', compact ? 'gap-2' : 'gap-3', className)}>
      {benefits.map(({ key, Icon, title, description }) => (
        <li key={key} className={cn('flex items-start', compact ? 'gap-2' : 'gap-3')}>
          <Icon
            aria-hidden
            className={cn(
              'shrink-0 text-muted-foreground',
              compact ? 'mt-px size-3.5' : 'mt-0.5 size-4'
            )}
          />
          <div className="min-w-0 space-y-0.5">
            <p className={cn('font-medium', compact ? 'text-xs' : 'text-sm')}>{title}</p>
            <p className="text-xs text-pretty text-muted-foreground">{description}</p>
          </div>
        </li>
      ))}
    </ul>
  )
}
