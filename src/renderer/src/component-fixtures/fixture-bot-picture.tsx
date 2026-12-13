// The bot picture menu as fixtures frame it: a sample bot, an upload stub, and New bot and Settings around
// the menu.
import { stubBots } from './fixture-bots'
import type { Bot } from '../../../shared/bot-types'
import { useBotPictureSetting } from '@/components/settings/bots/use-bot-picture-setting'
import { BotPictureButton } from '@/components/bots/BotPictureButton'
import { NewBotDialog } from '@/components/bots/NewBotDialog'

export const perf: Bot = {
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

// Original art drawn here: a cat face on a warm gradient, `size` px square.
export async function artPng(size = 512): Promise<File> {
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const c = canvas.getContext('2d')!
  const s = size / 512
  const g = c.createLinearGradient(0, 0, size, size)
  g.addColorStop(0, '#ffd8a8')
  g.addColorStop(1, '#ff8f6b')
  c.fillStyle = g
  c.fillRect(0, 0, size, size)
  c.fillStyle = '#2b2d42'
  c.beginPath()
  c.arc(256 * s, 300 * s, 150 * s, 0, Math.PI * 2)
  c.moveTo(140 * s, 210 * s)
  c.lineTo(170 * s, 90 * s)
  c.lineTo(230 * s, 170 * s)
  c.moveTo(372 * s, 210 * s)
  c.lineTo(342 * s, 90 * s)
  c.lineTo(282 * s, 170 * s)
  c.fill()
  c.fillStyle = '#fff'
  for (const x of [205, 307]) {
    c.beginPath()
    c.arc(x * s, 290 * s, 26 * s, 0, Math.PI * 2)
    c.fill()
  }
  const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/png'))
  return new File([blob], 'cat.png', { type: 'image/png' })
}

/** Answers uploads without a runtime. */
export function stubUpload(): void {
  stubBots([perf])
  const runtime = window.api.runtime
  const call = runtime.call
  Reflect.set(window.api, 'runtime', {
    ...runtime,
    call: async (request: Parameters<typeof call>[0]) => {
      if (request.method === 'bots.avatar.read') {
        return { ok: true, result: { png: null } }
      }
      if (request.method === 'bots.avatar.upload') {
        return { ok: true, result: { bot: { ...perf, avatar: 'upload:fixture' } } }
      }
      return call(request)
    }
  })
}

export const settle = (ms = 350): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export function dialog(): HTMLElement {
  return document.querySelector<HTMLElement>('[role="dialog"]')!
}

export async function paste(file: File): Promise<void> {
  const transfer = new DataTransfer()
  transfer.items.add(file)
  dialog().dispatchEvent(
    new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true })
  )
  await settle()
}

export async function dragOver(): Promise<void> {
  const transfer = new DataTransfer()
  transfer.items.add(new File(['x'], 'cat.png', { type: 'image/png' }))
  dialog().dispatchEvent(
    new DragEvent('dragenter', { dataTransfer: transfer, bubbles: true, cancelable: true })
  )
  await settle()
}

export function NewBot(): React.JSX.Element {
  return (
    <div className="h-[640px]">
      <NewBotDialog
        open
        onOpenChange={() => {}}
        initialName="Perf Manager"
        proposal={{ name: 'Perf Manager', purpose: '' }}
      />
    </div>
  )
}

// Settings > Picture as the settings root draws it (that view's imports don't load in fixtures).
export function SettingsPicture(): React.JSX.Element {
  const picture = useBotPictureSetting(perf, async () => perf)
  return (
    <BotPictureButton
      bot={perf}
      picture={picture}
      avatarClassName="size-12 text-xl"
      className="rounded-lg"
    />
  )
}

export function Settings(): React.JSX.Element {
  return (
    <div className="flex h-[380px] items-start gap-4 p-6">
      <SettingsPicture />
      <div className="pt-3 text-lg font-semibold">{perf.name}</div>
    </div>
  )
}

export const openPicture = async (frame: HTMLElement): Promise<void> => {
  frame.querySelector<HTMLButtonElement>('button[aria-label="Edit bot picture"]')?.click()
  await settle()
}
