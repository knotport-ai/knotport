// Drawing a bot's picture with an agent the person is signed in to: the words, the picture to restyle,
// who draws, and the looks made so far. One drawing runs at a time; leaving stops it.
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { cancelBotAvatarDraw, drawBotAvatar } from '@/lib/bot-avatar-studio-rpc'
import type { AvatarStudioFailure } from '../../../../../shared/bots/avatar-studio-result'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import { createNonSecureContextUuid as createBrowserUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import {
  BOT_AVATAR_DRAWERS,
  BOT_AVATAR_PAINTERS,
  type BotAvatarDrawer
} from '../../../../../shared/rpc-contract/bot-avatar-params'
import { decodeBase64Bytes } from '@/lib/base64-bytes'
import {
  avatarPngFromBlob,
  BotAvatarIntakeFailure,
  type BotAvatarIntakeError
} from '../bot-avatar-intake'
import { squareAvatarPng } from '../bot-avatar-upload'
import { useBotAgentMenu } from '../use-bot-agent-choices'
import { drawnLook, type AvatarLook } from './avatar-look'

export type AvatarStudioKind = 'drawing' | 'picture'
export type DrawnLook = { id: string; look: AvatarLook; by: BotAvatarDrawer }

export type AvatarStudioStatus =
  | { kind: 'idle' }
  | { kind: 'drawing'; by: BotAvatarDrawer; what: AvatarStudioKind }
  | { kind: 'failed'; by: BotAvatarDrawer; reason: AvatarStudioFailure; detail?: string }
  | { kind: 'reference-refused'; error: BotAvatarIntakeError }

export type AvatarStudio = {
  open: boolean
  setOpen: (open: boolean) => void
  prompt: string
  setPrompt: (prompt: string) => void
  /** The picture to restyle, base64 PNG. */
  reference: string | null
  takeReference: (image: Blob) => void
  dropReference: () => void
  /** The agents ready here; null while that is still being learned. */
  drawers: readonly BotAvatarDrawer[] | null
  drawer: BotAvatarDrawer | null
  pickDrawer: (drawer: BotAvatarDrawer) => void
  kind: AvatarStudioKind
  pickKind: (kind: AvatarStudioKind) => void
  canPaint: boolean
  status: AvatarStudioStatus
  canDraw: boolean
  draw: () => void
  cancel: () => void
  /** Newest last. */
  looks: readonly DrawnLook[]
  /** Forgets everything typed and made. */
  reset: () => void
}

const IDLE: AvatarStudioStatus = { kind: 'idle' }

export function useAvatarStudio(
  onLook: (look: AvatarLook) => void,
  /** Takes no new run while the bot is being made. */
  disabled = false
): AvatarStudio {
  const [open, setOpen] = useState(false)
  const [prompt, setPrompt] = useState('')
  const [reference, setReference] = useState<string | null>(null)
  const [picked, setPicked] = useState<BotAvatarDrawer | null>(null)
  const [wantedKind, setWantedKind] = useState<AvatarStudioKind>('drawing')
  const [status, setStatus] = useState<AvatarStudioStatus>(IDLE)
  const [looks, setLooks] = useState<readonly DrawnLook[]>([])
  const run = useRef<string | null>(null)
  // A drawing takes a minute: it lands on whatever the caller shows by then.
  const showLook = useRef(onLook)
  useEffect(() => {
    showLook.current = onLook
  }, [onLook])

  const menu = useBotAgentMenu(LOCAL_EXECUTION_HOST_ID, open, undefined, true, false)
  const drawers =
    menu.model.state === 'loading'
      ? null
      : BOT_AVATAR_DRAWERS.filter((agent) => menu.ready.includes(agent))
  const drawer =
    drawers?.find((agent) => agent === picked) ??
    drawers?.find((agent) => agent === menu.defaultAgent) ??
    drawers?.[0] ??
    null
  const canPaint = drawer !== null && BOT_AVATAR_PAINTERS.includes(drawer)
  const kind = canPaint ? wantedKind : 'drawing'

  const cancel = (): void => {
    if (run.current) {
      cancelBotAvatarDraw(run.current)
      run.current = null
      setStatus(IDLE)
    }
  }
  const stopRun = useEffectEvent(() => {
    if (run.current) {
      cancelBotAvatarDraw(run.current)
      run.current = null
    }
  })
  useEffect(() => () => stopRun(), [])

  const canDraw =
    !disabled &&
    drawer !== null &&
    status.kind !== 'drawing' &&
    (prompt.trim().length > 0 || reference !== null)

  const draw = (): void => {
    if (!canDraw || !drawer) {
      return
    }
    const requestId = createBrowserUuid()
    run.current = requestId
    setStatus({ kind: 'drawing', by: drawer, what: kind })
    const settle = (next: AvatarStudioStatus, look?: AvatarLook): void => {
      // A canceled run may still answer; what replaced it stays.
      if (run.current !== requestId) {
        return
      }
      run.current = null
      setStatus(next)
      if (look) {
        setLooks((made) => [...made, { id: requestId, look, by: drawer }])
        showLook.current(look)
      }
    }
    const failed = (reason: AvatarStudioFailure, detail?: string): void =>
      settle({ kind: 'failed', by: drawer, reason, ...(detail ? { detail } : {}) })
    void drawBotAvatar({
      requestId,
      agent: drawer,
      kind,
      prompt: prompt.trim(),
      ...(reference ? { reference } : {})
    })
      .then(async (result) => {
        if (!result.ok) {
          failed(result.reason, result.detail)
          return
        }
        const look: AvatarLook | null =
          result.kind === 'drawing'
            ? drawnLook(result.svg)
            : {
                kind: 'picture',
                png: await squareAvatarPng(
                  new Blob([decodeBase64Bytes(result.image)], { type: result.mediaType })
                )
              }
        if (look) {
          settle(IDLE, look)
        } else {
          failed('no-drawing')
        }
      })
      .catch((error: unknown) =>
        failed('failed', error instanceof Error ? error.message : undefined)
      )
  }

  return {
    open,
    setOpen,
    prompt,
    setPrompt,
    reference,
    takeReference: (image) => {
      setStatus((now) => (now.kind === 'drawing' ? now : IDLE))
      void avatarPngFromBlob(image).then(setReference, (error: unknown) => {
        if (error instanceof BotAvatarIntakeFailure) {
          setStatus((now) =>
            now.kind === 'drawing' ? now : { kind: 'reference-refused', error: error.error }
          )
        }
      })
    },
    dropReference: () => setReference(null),
    drawers,
    drawer,
    pickDrawer: setPicked,
    kind,
    pickKind: setWantedKind,
    canPaint,
    status,
    canDraw,
    draw,
    cancel,
    looks,
    reset: () => {
      cancel()
      setOpen(false)
      setPrompt('')
      setReference(null)
      setStatus(IDLE)
      setLooks([])
    }
  }
}
