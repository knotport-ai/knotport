import { useSyncExternalStore } from 'react'
import { updateBotReporting } from '@/components/bots/bot-update-reporting'
import { publishBots, readBots, subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { stubBots } from '../../component-fixtures/fixture-bots'
import { uploadAvatar } from '../../../../shared/bot-avatar'
import type { Bot } from '../../../../shared/bot-types'
import { applyBotUpdates, BotAvatarUpload } from '../../../../shared/rpc-contract/bots-params'
import { BotUpdate } from '../../../../shared/rpc-contract/bots-lifecycle-params'
import { DEFAULT_CHIEF_OF_STAFF_CONFIG } from '../../../../shared/bots/chief-of-staff-policy'
import { useBotPictureSetting } from '../settings/bots/use-bot-picture-setting'
import { BotPictureButton } from './BotPictureButton'

const bot: Bot = {
  id: 'perf',
  name: 'Perf Manager',
  hostId: 'local',
  folder: 'perf',
  folderWorkspaceId: 'fw-perf',
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: null,
  createdAt: 1,
  updatedAt: 1
}

// A 64 px warm gradient with a dark circle, saved as the bot's upload.
const UPLOAD_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAACh0lEQVR42tXZV27bUBCF4dlPkE1kO+m9995VXCRZkpsky06znd577z27OZm54IMDBPYdiry8A5wFfP+DIHJI+NPH7xn84vXwk9fFD14H3zv4Ni37OiX7Min7PIFPvHF85LXxgdfC+xbe8Zp4yxvDG14Drxt4VZe9rMlejMqej+AZbxhPeUN4wqvicRWPeBU85JXxgFfC/RLuXZTdvSC7c152+xxu8c7iJu8MbvBOk2k9rnOAZT0WJcCwHounyLQeCxJgWI+Fk2Raj3kJMKzH/Akyrcc1DrCsx9XjZFrvAizrceUYmda7AMt6XD5KpvUuwLIel46QaT3mJMCwHnOHKW/9qtVr8tNjVgIy1rN4+WWox+whykq/ovs/JQPr0ZeAYvRJw2B69A/SgPrU9H8y0uoxwwFF65OGVHr0JKB4fdKg16N3gCLRJw1KPboSEPRXu3KARo/ufopHnzRo9OhIQET6pMFbj84+0v7Xhgjw1mOaA7J+UsggwFuPqb0Umz5p8NO7AM0zZsAALz0m95DqCTlcgJ/eBWie7wMGeOkxsZu0byeBAvz0LiA+fdLgocf4LlK918amR1sCFG/l4QL89GjvJNVNIWCAlx4tCVBcRMIF+OnR2kGqe07AAC89mhKgu0ZFpUdzO2lvaSECvPUY4wDlJTBEgLceDQlQ3zHj0aOxjdJdYSPRoy4BaW7IOQZo9KhvpdQX8Bj0qElA+vt94XrUttCAXx+K1WOUA7L4+hDyV7tUj5HNlNW3k0L0LiDrLz/ZPiksr8fwJsrju9XSm4Lq7USrdwF56j3fa1PrMbSRTOtdgGU9qhvItB4VCTCsR2U9mdajLAGG9SivI9N6lCTAsB6ltX8BVudnY3qOuCwAAAAASUVORK5CYII='

function Picture({ disabled = false }: { disabled?: boolean }): React.JSX.Element {
  const [shown = bot] = useSyncExternalStore(subscribeToBotChanges, readBots, readBots)
  const picture = useBotPictureSetting(shown, (updates) => updateBotReporting(shown, updates))
  return (
    <div className="flex h-[270px] items-start gap-4 p-6">
      <BotPictureButton
        bot={shown}
        picture={picture}
        avatarClassName="size-12 text-xl"
        disabled={disabled}
      />
      <div className="pt-3 text-lg font-semibold">{bot.name}</div>
    </div>
  )
}

function stubPictures(initial: Bot, initialPng: string | null = null): void {
  let saved = initial
  let png = initialPng
  stubBots([saved])
  const runtime = window.api.runtime
  const call = runtime.call
  Reflect.set(window.api, 'runtime', {
    ...runtime,
    call: async (request: Parameters<typeof call>[0]) => {
      switch (request.method) {
        case 'bots.list':
          return { ok: true, result: { bots: [saved] } }
        case 'bots.update': {
          const { botId, updates } = BotUpdate.parse(request.params)
          if (botId !== saved.id) {
            return call(request)
          }
          saved = { ...applyBotUpdates(saved, updates), updatedAt: saved.updatedAt + 1 }
          return { ok: true, result: { bot: saved } }
        }
        case 'bots.avatar.read':
          return { ok: true, result: { png } }
        case 'bots.avatar.upload': {
          const upload = BotAvatarUpload.parse(request.params)
          if (upload.botId !== saved.id) {
            return call(request)
          }
          png = upload.png
          const updatedAt = saved.updatedAt + 1
          saved = { ...saved, avatar: uploadAvatar(String(updatedAt)), updatedAt }
          publishBots([saved])
          return { ok: true, result: { bot: saved } }
        }
        default:
          return call(request)
      }
    }
  })
}

const openPicture = async (frame: HTMLElement): Promise<void> => {
  frame.querySelector<HTMLButtonElement>('button[aria-label="Edit bot picture"]')?.click()
  await new Promise((resolve) => setTimeout(resolve, 400))
}

// A bot that stored an older Knotport's mascot shows its generated face, the face's choice current.
export const generatedFace = defineFixture({
  width: 420,
  setup: () => stubPictures({ ...bot, avatar: 'mascot:D1' }),
  render: () => <Picture />,
  interact: openPicture
})

export const uploaded = defineFixture({
  width: 420,
  setup: () => stubPictures({ ...bot, avatar: 'upload:1' }, UPLOAD_PNG),
  render: () => <Picture />,
  interact: openPicture
})

export const narrow = defineFixture({
  width: 224,
  setup: () => stubPictures(bot),
  render: () => <Picture />,
  interact: openPicture
})

export const chiefOfStaff = defineFixture({
  width: 420,
  setup: () => stubPictures({ ...bot, chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG }),
  render: () => <Picture />,
  interact: openPicture
})

export const readOnly = defineFixture({
  width: 420,
  setup: () => stubPictures(bot),
  render: () => <Picture disabled />
})
