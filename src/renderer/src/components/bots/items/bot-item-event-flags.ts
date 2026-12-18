// The yes-or-no fields an item's `edited` event carries, as Activity reads them: the owner letting the bot
// close the item, and the bot declaring it self-closing. Sentences, never diffs.
import type { Translate } from '@/i18n/use-translate'

export type FlagChange = { field: 'autoClose' | 'selfClosing'; to: boolean }

/** The two yes-or-no fields an `edited` event carries: the owner letting the bot close the item, and
 *  the bot declaring it self-closing. */
export function flagChange(field: string, change: unknown): FlagChange | null {
  if (field !== 'autoClose' && field !== 'selfClosing') {
    return null
  }
  const to = typeof change === 'object' && change !== null && 'to' in change ? change.to : null
  return typeof to === 'boolean' ? { field, to } : null
}

export function flagWords({ field, to }: FlagChange, t: Translate): string {
  if (field === 'autoClose') {
    return to
      ? t('bots.items.activity.autoCloseGranted', 'let the bot close this once its work clears')
      : t('bots.items.activity.autoCloseTakenBack', 'took back letting the bot close this')
  }
  return to
    ? t(
        'bots.items.activity.selfClosingDeclared',
        'declared this self-closing: nothing to hand over'
      )
    : t('bots.items.activity.selfClosingWithdrawn', 'withdrew self-closing')
}
