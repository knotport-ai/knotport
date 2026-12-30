// What this window told its owner a yes may do twice, which their next yes to the same thing says back.
import { createBesideConfirmations } from '../../../../shared/bots/bot-beside-confirm'
import { botFailureOf } from './bot-presentation'

export const { sayYes } = createBesideConfirmations((error) => botFailureOf(error))
