import { getUiLanguageChoiceLabel, UI_LANGUAGE_CHOICES } from '@/i18n/supported-languages'
import { translate } from '@/i18n/i18n'
import { usePluginLanguagePacks } from '@/store/plugins/localization/plugin-language-packs'

/** Knotport's languages, labelled as the language picker lists them, and installed language packs. */
export function useUiLanguagePickerLabels() {
  const packs = usePluginLanguagePacks()
  const choices = UI_LANGUAGE_CHOICES.map((choice) => getUiLanguageChoiceLabel(choice, translate))
  return { packs, choices }
}
