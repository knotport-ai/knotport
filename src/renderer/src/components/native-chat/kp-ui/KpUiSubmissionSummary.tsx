import { useTranslate } from '@/i18n/use-translate'
import { isKpUiList } from '../../../../../shared/kp-ui/expression/kp-ui-expression'
import { printKpUiValue } from '../../../../../shared/kp-ui/expression/kp-ui-text-parts'
import type { KpUiSubmission } from '../../../../../shared/kp-ui/kp-ui-submission'

/** What the reader chose in a visual, in place of the tag that tells the Bot. */
export function KpUiSubmissionSummary({
  submission: { label, values }
}: {
  submission: KpUiSubmission
}): React.JSX.Element {
  const t = useTranslate()
  const words = {
    yes: t('components.native-chat.visualBlock.yes', 'Yes'),
    no: t('components.native-chat.visualBlock.no', 'No')
  }
  const entries = Object.entries(values)
  return (
    <div data-kp-ui-submission className="flex min-w-0 flex-col gap-1.5 text-sm">
      <span className="font-medium [overflow-wrap:anywhere]">{label}</span>
      {entries.length > 0 ? (
        <dl className="flex min-w-0 flex-wrap gap-1.5 text-xs">
          {entries.map(([name, value]) => (
            <div key={name} className="flex min-w-0 gap-1.5 rounded-md bg-foreground/7 px-2 py-0.5">
              <dt className="opacity-70">{name}</dt>
              <dd className="m-0 min-w-0 [overflow-wrap:anywhere]">
                {isKpUiList(value)
                  ? value.map((entry) => printKpUiValue(entry, words)).join(', ')
                  : printKpUiValue(value, words)}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  )
}
