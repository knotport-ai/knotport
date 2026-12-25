import { useEffect, useRef, useState } from 'react'
import { isKpUiList, type KpUiValue } from '../../../../../shared/kp-ui/expression/kp-ui-expression'
import {
  printKpUiValue,
  type KpUiValueWords
} from '../../../../../shared/kp-ui/expression/kp-ui-text-parts'
import { KP_UI_LIMITS } from '../../../../../shared/kp-ui/kp-ui-limits'

/** How long a button says it copied, long enough to read and short enough not to linger. */
export const KP_UI_COPIED_MS = 1500

/** What a value is on the clipboard: text as written, digits without grouping, a list one per line. */
export function kpUiClipboardText(value: KpUiValue, words?: KpUiValueWords): string {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : ''
  }
  if (isKpUiList(value)) {
    return value.map((item) => kpUiClipboardText(item, words)).join('\n')
  }
  if (value !== null && typeof value === 'object') {
    return JSON.stringify(value, null, 2)
  }
  return value === null ? '' : printKpUiValue(value, words)
}

/** Copies on the reader's own machine; the Bot never hears of it. */
export function useKpUiCopy(): { copied: boolean; copy: (text: string) => void } {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (timer.current !== null) {
        clearTimeout(timer.current)
      }
    }
  }, [])
  return {
    copied,
    copy: (text) => {
      const write = window.api?.ui?.writeClipboardText
      const written = write
        ? write(text.slice(0, KP_UI_LIMITS.blockChars))
        : navigator.clipboard.writeText(text)
      void written.then(
        () => {
          if (!mounted.current) {
            return
          }
          if (timer.current !== null) {
            clearTimeout(timer.current)
          }
          setCopied(true)
          timer.current = setTimeout(() => {
            timer.current = null
            setCopied(false)
          }, KP_UI_COPIED_MS)
        },
        () => setCopied(false)
      )
    }
  }
}
