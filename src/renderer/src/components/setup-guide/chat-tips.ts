import type { Translate } from '@/i18n/use-translate'

export function chatTips(t: Translate) {
  return [
    {
      title: t('quickTips.chat.draft', 'Start a draft'),
      description: t(
        'quickTips.chat.draftHint',
        'Type a question or choose a prompt to edit before sending.'
      ),
      target: 'composer'
    },
    {
      title: t('quickTips.chat.model', 'Choose a model'),
      description: t(
        'quickTips.chat.modelHint',
        'Open Model to choose a provider and model for this chat.'
      ),
      target: 'model'
    },
    {
      title: t('quickTips.chat.second', 'Start a second chat'),
      description: t(
        'quickTips.chat.secondHint',
        'Use + in the tab bar to start another chat and keep this one open.'
      ),
      target: 'newChat'
    },
    {
      title: t('quickTips.chat.home', 'Check Home'),
      description: t(
        'quickTips.chat.homeHint',
        'Open Home in the right sidebar to see which items need your attention.'
      ),
      target: 'home'
    }
  ] as const
}

export type ChatTipTarget = ReturnType<typeof chatTips>[number]['target']
