import { useTranslate } from '@/i18n/use-translate'
import type { KpUiMarkdownWords } from '../../../../../shared/kp-ui/document/kp-ui-markdown'

/** The words a block's Markdown and values are written with, in the reader's language. */
export function useKpUiWords(): KpUiMarkdownWords {
  const t = useTranslate()
  return {
    yes: t('components.native-chat.visualBlock.yes', 'Yes'),
    no: t('components.native-chat.visualBlock.no', 'No'),
    tooLarge: t(
      'components.native-chat.visualBlock.tooLarge',
      'This visual was too large to display.'
    ),
    replyToChoose: (label) =>
      t('components.native-chat.visualBlock.replyToChoose', 'Reply “{{label}}” to choose.', {
        label
      })
  }
}
