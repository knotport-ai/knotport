import { defineFixture } from '../../component-fixtures/component-fixture'
import { isUploadAvatar } from '../../../../shared/bot-avatar'
import type { Bot } from '../../../../shared/bot-types'
import type { BotPictureSetting } from '../settings/bots/use-bot-picture-setting'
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
  slack: { appId: 'A1', teamId: 'T1' },
  linear: null,
  github: null,
  chatSessionId: null,
  createdAt: 1,
  updatedAt: 1
}

// A 64 px warm gradient with a dark circle, saved as the bot's upload.
const UPLOAD_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAACh0lEQVR42tXZV27bUBCF4dlPkE1kO+m9995VXCRZkpsky06znd577z27OZm54IMDBPYdiry8A5wFfP+DIHJI+NPH7xn84vXwk9fFD14H3zv4Ni37OiX7Min7PIFPvHF85LXxgdfC+xbe8Zp4yxvDG14Drxt4VZe9rMlejMqej+AZbxhPeUN4wqvicRWPeBU85JXxgFfC/RLuXZTdvSC7c152+xxu8c7iJu8MbvBOk2k9rnOAZT0WJcCwHounyLQeCxJgWI+Fk2Raj3kJMKzH/Akyrcc1DrCsx9XjZFrvAizrceUYmda7AMt6XD5KpvUuwLIel46QaT3mJMCwHnOHKW/9qtVr8tNjVgIy1rN4+WWox+whykq/ovs/JQPr0ZeAYvRJw2B69A/SgPrU9H8y0uoxwwFF65OGVHr0JKB4fdKg16N3gCLRJw1KPboSEPRXu3KARo/ufopHnzRo9OhIQET6pMFbj84+0v7Xhgjw1mOaA7J+UsggwFuPqb0Umz5p8NO7AM0zZsAALz0m95DqCTlcgJ/eBWie7wMGeOkxsZu0byeBAvz0LiA+fdLgocf4LlK918amR1sCFG/l4QL89GjvJNVNIWCAlx4tCVBcRMIF+OnR2kGqe07AAC89mhKgu0ZFpUdzO2lvaSECvPUY4wDlJTBEgLceDQlQ3zHj0aOxjdJdYSPRoy4BaW7IOQZo9KhvpdQX8Bj0qElA+vt94XrUttCAXx+K1WOUA7L4+hDyV7tUj5HNlNW3k0L0LiDrLz/ZPiksr8fwJsrju9XSm4Lq7USrdwF56j3fa1PrMbSRTOtdgGU9qhvItB4VCTCsR2U9mdajLAGG9SivI9N6lCTAsB6ltX8BVudnY3qOuCwAAAAASUVORK5CYII='

function Picture({ avatar }: { avatar: string | null }): React.JSX.Element {
  const shown: Bot = { ...bot, avatar }
  const picture: BotPictureSetting = {
    uploaded: isUploadAvatar(avatar),
    upload: () => {},
    useFace: () => {},
    shuffle: () => {},
    undo: () => {}
  }
  return (
    <div className="flex h-[220px] items-start gap-4 p-6">
      <BotPictureButton bot={shown} picture={picture} avatarClassName="size-12 text-xl" />
      <div className="pt-3 text-lg font-semibold">{bot.name}</div>
    </div>
  )
}

const openPicture = async (frame: HTMLElement): Promise<void> => {
  frame.querySelector<HTMLButtonElement>('button[aria-label="Edit bot picture"]')?.click()
  await new Promise((resolve) => setTimeout(resolve, 400))
}

// A bot that stored an older Knotport's mascot shows its generated face, the face's choice current.
export const generatedFace = defineFixture({
  width: 420,
  render: () => <Picture avatar="mascot:D1" />,
  interact: openPicture
})

export const uploaded = defineFixture({
  width: 420,
  // The button's own avatar reads the saved upload from the host.
  setup: () => {
    const runtime: unknown = window.api.runtime
    Reflect.set(window.api, 'runtime', {
      ...(typeof runtime === 'object' ? runtime : {}),
      call: async ({ method }: { method: string }) =>
        method === 'bots.avatar.read'
          ? { ok: true, result: { png: UPLOAD_PNG } }
          : { ok: false, error: { code: 'runtime_error', message: method } }
    })
  },
  render: () => <Picture avatar="upload:1" />,
  interact: openPicture
})
