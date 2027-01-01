import { useId } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import {
  ATTENTION_CATEGORIES,
  type AttentionCategory
} from '../../../../../shared/attention/attention-settings'
import { categoryLabel } from './rhythm-copy'

/** Which alerts never wait. None is chosen until the owner does. */
export function RhythmLetThrough({
  chosen,
  onChange
}: {
  chosen: readonly AttentionCategory[]
  onChange: (chosen: AttentionCategory[]) => void
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  return (
    <div data-settings-row="" role="group" aria-labelledby={id} className="space-y-2.5 py-3">
      <div className="space-y-0.5">
        <Label id={id}>{t('settings.rhythm.letThrough', 'Always let through')}</Label>
        <p className="text-xs text-muted-foreground">
          {t(
            'settings.rhythm.letThroughDetail',
            'These alert you even while you sleep or during Do Not Disturb. So does an answer that comes within the hour to something you asked in a chat. Requests for approval only ever wait during Do Not Disturb.'
          )}
        </p>
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(14rem,100%),1fr))] gap-x-4 gap-y-2">
        {ATTENTION_CATEGORIES.map((category) => (
          <Label key={category} variant="dialog">
            <Checkbox
              checked={chosen.includes(category)}
              onCheckedChange={(checked) =>
                onChange(
                  ATTENTION_CATEGORIES.filter((entry) =>
                    entry === category ? checked === true : chosen.includes(entry)
                  )
                )
              }
            />
            {categoryLabel(category, t)}
          </Label>
        ))}
      </div>
    </div>
  )
}
