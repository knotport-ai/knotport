import { CloudOff } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'

/** The sync service is not answering: said plainly, while nobody is shown online. */
export function PeopleUnreachableLine({ loading }: { loading: boolean }): React.JSX.Element {
  const t = useTranslate()
  return (
    <p
      data-people-unreachable=""
      className="flex items-start gap-1.5 px-2 py-1 text-xs leading-4 text-muted-foreground"
    >
      <CloudOff className="mt-px size-3.5 shrink-0" aria-hidden />
      {loading
        ? t('people.section.unreachableLoading', 'Can’t reach Knotport. Trying again.')
        : t('people.section.unreachable', 'Can’t reach Knotport. This list may be out of date.')}
    </p>
  )
}
