// The words an item's Activity lines put in: a changed field's name and a status, as the desktop says them.
import { botItemStatusName } from '../../../../src/shared/bots/bot-item-status-name'
import { BOT_ITEM_STATUSES } from '../../../../src/shared/bots/bot-items'
import type { Translate } from '../../i18n/mobile-i18n'

export function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

export function fieldName(field: string, t: Translate): string {
  return field === 'doneMeans'
    ? t('bots.items.field.doneMeansLower', 'done means')
    : field === 'description'
      ? t('bots.items.field.description', 'description')
      : t('bots.items.field.title', 'title')
}

export function statusWord(value: unknown, t: Translate): string {
  const status = BOT_ITEM_STATUSES.find((entry) => entry === value)
  return status ? botItemStatusName(status, t) : str(value)
}

/** The two yes-or-no fields an `edited` event carries: the owner letting the bot close the item, and
 *  the bot declaring it self-closing; null for a text field, which shows its diff. */
export function flagWords(field: string, change: unknown, t: Translate): string | null {
  if (field !== 'autoClose' && field !== 'selfClosing') {
    return null
  }
  const to = typeof change === 'object' && change !== null && 'to' in change ? change.to : null
  if (typeof to !== 'boolean') {
    return null
  }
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
