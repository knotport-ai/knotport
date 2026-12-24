// Where a bot's picture comes from: its uploaded PNG, read once per version, else the face generated
// from its id.
import { useEffect, useState, useSyncExternalStore } from 'react'
import { readBotAvatarImage } from '@/lib/bot-catalog'
import { readBotHostState, subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'
import { botHostGeneration, useBotHostGeneration } from '@/lib/bot-host-link-read'
import { botRefKey, type BotOnHost, type BotRef } from '@/lib/bot-hosts'
import { botFaceSeed, botUploadVersion } from '../../../../shared/bot-avatar'
import type { Bot } from '../../../../shared/bot-types'
import { readAvatarDrawing } from '../../../../shared/avatars/drawing/animated-avatar'
import type { AvatarDrawing } from '../../../../shared/avatars/drawing/avatar-drawing-sanitizer'
import { generatedAvatar } from '../../../../shared/avatars/generated-avatar'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'

/** A read that failed (its host away or unreachable) says nothing about the picture, so it never
 *  replaces one already shown; one that answered null means the host has no picture for the bot. */
type UploadRead = BotUpload | 'failed'

/** An uploaded picture as a data URL, and the moving drawing it is a still of, when it is one. */
export type BotUpload = { src: string | null; drawing: AvatarDrawing | null }

type UploadEntry = {
  version: string
  generation: number
  read: Promise<UploadRead>
  // The finished answer, for a caller that may not ask the host now; undefined until it lands.
  upload?: BotUpload
  loaded: boolean
}

// Each bot's current upload only (by botRefKey), so a replaced picture is let go. A version names the
// upload's bytes, so a picture read once is kept; a failed read is dropped so the next try reads
// again, and an empty answer is read again once its host comes back (it may have changed while away).
const uploads = new Map<string, UploadEntry>()
// Told a bot's key (botRefKey) when a picture lands in the cache, so a view showing that bot's initial
// from its own failed or empty read takes the picture another view read.
const loadListeners = new Set<(key: string) => void>()

/** Hears each bot picture that lands in the shared cache, by botRefKey. */
export function subscribeToBotUploadLoads(listener: (key: string) => void): () => void {
  loadListeners.add(listener)
  return () => loadListeners.delete(listener)
}

function uploadRead(bot: BotRef, version: string, generation: number): Promise<UploadRead> {
  const key = botRefKey(bot)
  const cached = uploads.get(key)
  if (cached?.version === version && (cached.loaded || cached.generation === generation)) {
    return cached.read
  }
  const entry: UploadEntry = {
    version,
    generation,
    loaded: false,
    read: Promise.resolve<UploadRead>('failed')
  }
  entry.read = readBotAvatarImage(bot).then(
    (image): UploadRead => {
      const upload = {
        src: image ? `data:image/png;base64,${image.png}` : null,
        // Checked again here: the host it came from may be someone else's computer.
        drawing: readAvatarDrawing(image?.svg)
      }
      entry.upload = upload
      entry.loaded = upload.src !== null
      if (entry.loaded) {
        // The version names the bytes, so a picture read for it stays good even if a later read for
        // the same version (after its host came back) took this one's place and is still out or failed.
        const current = uploads.get(key)
        if (current !== entry && (!current || (current.version === version && !current.loaded))) {
          uploads.set(key, entry)
        }
        if (uploads.get(key) === entry) {
          loadListeners.forEach((listener) => listener(key))
        }
      }
      return upload
    },
    (): UploadRead => {
      if (uploads.get(key) === entry) {
        uploads.delete(key)
      }
      return 'failed'
    }
  )
  uploads.set(key, entry)
  return entry.read
}

/** The picture already loaded for this version, if any: shown without a read, even while its host is away. */
function loadedUploadRead(bot: BotRef, version: string): Promise<UploadRead> | null {
  const cached = uploads.get(botRefKey(bot))
  return cached?.version === version && cached.loaded ? cached.read : null
}

/** The shared cache's finished read of that version, if any: a data URL or null; undefined when none,
 *  or when it answered null before its host last came back (so it is read again). */
export function peekBotUploadSrc(bot: BotRef, version: string): string | null | undefined {
  return peekBotUpload(bot, version)?.src
}

function peekBotUpload(bot: BotRef, version: string): BotUpload | undefined {
  const cached = uploads.get(botRefKey(bot))
  if (cached?.version !== version) {
    return undefined
  }
  return cached.loaded || cached.generation === botHostGeneration(bot.hostId)
    ? cached.upload
    : undefined
}

/** The bot's uploaded picture through the shared cache; undefined when the read failed. */
export function readBotUpload(bot: BotRef, version: string): Promise<BotUpload | undefined> {
  return uploadRead(bot, version, botHostGeneration(bot.hostId)).then((read) =>
    read === 'failed' ? undefined : read
  )
}

/** Its data URL alone; null for none, undefined when the read failed. */
export function readBotUploadSrc(bot: BotRef, version: string): Promise<string | null | undefined> {
  return readBotUpload(bot, version).then((upload) => upload?.src)
}

/** Only an away paired server is offline; this computer, or a host not listed, is tried. */
function useBotHostAway(hostId: ExecutionHostId): boolean {
  const read = (): boolean => readBotHostState(hostId) === 'offline'
  return useSyncExternalStore(subscribeToBotChanges, read, read)
}

type AvatarBot = Pick<Bot, 'id' | 'avatar'> & BotOnHost

/** A Gaze 3D face drawn from `seed`: the bot's rolled seed, else its id, so a rename never changes it. */
export function botFaceSrc(seed: string): string {
  return generatedAvatar('gaze-3d', seed, false).src
}

/** The bot's uploaded picture, else its face. */
export function useBotAvatarSrc(bot: AvatarBot): string {
  return useBotUploadSrc(bot) ?? botFaceSrc(botFaceSeed(bot))
}

/** The bot's uploaded picture once read; null for none, or until it loads. */
export function useBotUploadSrc(bot: AvatarBot): string | null {
  return useBotUpload(bot)?.src ?? null
}

/** The same picture with its moving drawing. */
export function useBotUpload(bot: AvatarBot): BotUpload | null {
  const version = botUploadVersion(bot.avatar)
  const { hostId, id } = bot
  // The picture shown is bound to this host, bot and version.
  const uploadKey = version ? `${botRefKey({ hostId, id })}|${version}` : null
  const [upload, setUpload] = useState<{ key: string; read: BotUpload } | null>(null)
  const away = useBotHostAway(hostId)
  // A paired server's picture read while it was away (as at launch, from its kept list) failed;
  // its coming back reads it again, so the row never stays on the initial.
  const generation = useBotHostGeneration(hostId)
  useEffect(() => {
    if (!uploadKey || !version) {
      return
    }
    const ref = { hostId, id }
    let live = true
    // A version names the bytes, so a picture shown for it stays: an empty answer for the same version
    // never hides it, whatever the shared cache holds by then (another view may have put an older
    // version of this bot there).
    const show = (read: BotUpload): void => {
      if (live) {
        setUpload((shown) =>
          read.src === null && shown?.key === uploadKey && shown.read.src
            ? shown
            : { key: uploadKey, read }
        )
      }
    }
    // A picture loaded for this version by any read (another view's, or one from before the host came
    // back that answered late) shows here too.
    const showLoaded = (): boolean => {
      const loaded = peekBotUpload(ref, version)
      if (loaded?.src) {
        show(loaded)
      }
      return Boolean(loaded?.src)
    }
    const key = botRefKey(ref)
    const stopLoads = subscribeToBotUploadLoads((loadedKey) => {
      if (loadedKey === key) {
        showLoaded()
      }
    })
    // An away server can't answer, but a picture already loaded from it still shows.
    const pending = away ? loadedUploadRead(ref, version) : uploadRead(ref, version, generation)
    void pending?.then((read) => {
      if (read !== 'failed' && (read.src || !showLoaded())) {
        show(read)
      }
    })
    return () => {
      live = false
      stopLoads()
    }
  }, [hostId, id, uploadKey, version, away, generation])
  return uploadKey && upload?.key === uploadKey && upload.read.src ? upload.read : null
}
