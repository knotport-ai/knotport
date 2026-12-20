import verifyBoilerplate from '../i18n/locales/bot-item-verify-boilerplate.json'
import { botItemQuestionLine, type BotItemQuestionView } from './bot-item-ask'
import { BOT_ITEM_DELIVERY_QUESTION } from './bot-item-delivery'
import {
  isGenericBotItemVerifyPrompt,
  resolveBotItemOwnerActionFromQuestion,
  type BotItemOwnerAction
} from './bot-item-owner-action'

function verifyLineKey(text: string): string {
  return text
    .normalize('NFKC')
    .trim()
    .replace(/^[¿¡]+|[?!.。！]+$/gu, '')
    .trim()
    .toLowerCase()
}

// Persisted prompts can come from a different locale than the UI reading them.
const REPEATED_VERIFY_LINES = new Set([
  verifyLineKey(BOT_ITEM_DELIVERY_QUESTION),
  ...Object.values(verifyBoilerplate).flat().map(verifyLineKey)
])

function isRepeatedVerifyLine(text: string): boolean {
  return isGenericBotItemVerifyPrompt(text) || REPEATED_VERIFY_LINES.has(verifyLineKey(text))
}

/** In a task row, the Verify group already names the request. Show only a specific check. */
export function botItemOwnerActionRow(
  question: BotItemQuestionView
): BotItemOwnerAction & { line: number | undefined } {
  const action = resolveBotItemOwnerActionFromQuestion(question)
  const line = question.decisions?.[0]?.line
  if ((action.intent !== 'verify' && !action.delivery) || !isRepeatedVerifyLine(action.detail)) {
    return { ...action, line }
  }
  const specific = question.decisions?.slice(1).find((decision) => {
    const detail = botItemQuestionLine(decision.question)
    return detail && !isRepeatedVerifyLine(detail)
  })
  return {
    ...action,
    detail: specific ? botItemQuestionLine(specific.question) : '',
    line: specific?.line
  }
}
