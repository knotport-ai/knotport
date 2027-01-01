// The one-time card that a bot used a worker, and that it is its owner's to change: owed from the first
// worker a bot starts in its owner's chat, unless they already chose, and settled once they answer or choose.
import type { Bot } from '../../shared/bot-types'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'

type IntroRuntime = Pick<KnotportRuntimeService, 'requireStore'>

export function botUsedWorker(runtime: IntroRuntime, bot: Pick<Bot, 'codeWork'>): void {
  const store = runtime.requireStore()
  const { botWorkersIntro, botCodeWork } = store.getSettings()
  if (botWorkersIntro === undefined && botCodeWork === undefined && bot.codeWork === undefined) {
    store.updateSettings?.({ botWorkersIntro: 'due' }, { notifyListeners: true })
  }
}

export function ownerChoseCodeWork(runtime: IntroRuntime): void {
  const store = runtime.requireStore()
  if (store.getSettings().botWorkersIntro !== 'told') {
    store.updateSettings?.({ botWorkersIntro: 'told' }, { notifyListeners: true })
  }
}
