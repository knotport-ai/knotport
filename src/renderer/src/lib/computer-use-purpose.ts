import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'

export function computerUsePurpose(t: Translate = translate): string {
  return t(
    'settings.computerUse.purpose',
    'Knotport needs Accessibility and Screen Recording for Computer Use (CUA) so agents can inspect and operate local desktop apps on your behalf.'
  )
}
