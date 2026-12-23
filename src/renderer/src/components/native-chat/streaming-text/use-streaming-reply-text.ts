import { useLayoutEffect, useRef } from 'react'
import type { NativeChatStreamingTextEffect } from '../../../../../shared/native-chat/settings/native-chat-appearance-settings'
import {
  attachStreamingText,
  supportsStreamingTextEffects,
  type StreamingTextSurface
} from './streaming-text-painter'
import './streaming-text.css'

/** Plays a reply's words and code as they are drawn into `root`, while it is `growing`. */
export function useStreamingReplyText(
  root: React.RefObject<HTMLElement | null>,
  effect: NativeChatStreamingTextEffect,
  growing: boolean,
  /** The text shown came at once (the window was hidden, or it is a save): it does not play. */
  plain: boolean
): void {
  const surface = useRef<StreamingTextSurface | null>(null)
  useLayoutEffect(() => {
    const element = root.current
    if (!growing || effect === 'off' || !element || !supportsStreamingTextEffects()) {
      return
    }
    const attached = attachStreamingText(element, {
      kind: effect === 'soft-edge' ? 'soft-edge' : 'code-only'
    })
    surface.current = attached
    return () => {
      surface.current = null
      attached.end()
    }
  }, [root, effect, growing])
  useLayoutEffect(() => {
    if (plain) {
      surface.current?.settle()
    }
  })
}
