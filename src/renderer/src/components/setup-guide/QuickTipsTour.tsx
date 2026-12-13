import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { autoUpdate, computePosition, flip, offset, shift } from '@floating-ui/dom'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { chatTips, moreTips } from './chat-tips'

const fallback = '[data-contextual-tour-target="setup-guide-entry"]'

function visible(selector: string): HTMLElement | undefined {
  return Array.from(document.querySelectorAll<HTMLElement>(selector)).find((node) => {
    const rect = node.getBoundingClientRect()
    return (
      rect.width &&
      rect.height &&
      rect.top < window.innerHeight &&
      rect.bottom > 0 &&
      rect.left < window.innerWidth &&
      rect.right > 0 &&
      node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
    )
  })
}

export function QuickTipsTour(): React.JSX.Element {
  const t = useTranslate()
  const [index, setIndex] = useState(0)
  const [more, setMore] = useState(false)
  const steps = more ? moreTips : chatTips
  const [title, description, example, selector, alternate] = steps[index]
  const last = index === steps.length - 1
  const card = useRef<HTMLDivElement>(null)
  const ring = useRef<HTMLDivElement>(null)
  const close = useAppStore((state) => state.closeModal)
  const profile = useAppStore((state) => state.activeKnotportProfileId)
  const originalProfile = useRef(profile)

  useEffect(() => {
    if (profile !== originalProfile.current) {
      close()
    }
  }, [profile, close])

  useEffect(() => {
    const escape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        close()
      }
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [close])

  useLayoutEffect(() => {
    const tip = card.current
    const mark = ring.current
    if (!tip || !mark) {
      return
    }
    let stop: (() => void) | undefined
    let current: HTMLElement | undefined
    let revision = 0
    let frame = 0
    const locate = (): void => {
      const target = visible(selector) ?? (alternate && visible(alternate))
      const anchor = target || visible(fallback)
      if (current === anchor && stop) {
        return
      }
      current = anchor
      stop?.()
      revision = revision + 1
      mark.hidden = !target
      if (!anchor) {
        Object.assign(tip.style, { left: '12px', top: '64px' })
        return
      }
      stop = autoUpdate(anchor, tip, () => {
        revision = revision + 1
        const version = revision
        const r = anchor.getBoundingClientRect()
        Object.assign(mark.style, {
          left: `${r.x - 2}px`,
          top: `${r.y - 2}px`,
          width: `${r.width + 4}px`,
          height: `${r.height + 4}px`
        })
        void computePosition(anchor, tip, {
          strategy: 'fixed',
          placement: r.left < 300 ? 'right' : r.top < 70 ? 'bottom' : 'top',
          middleware: [offset(12), flip({ padding: 10 }), shift({ padding: 10, crossAxis: true })]
        }).then(({ x, y }) => {
          if (version === revision) {
            Object.assign(tip.style, { left: `${Math.round(x)}px`, top: `${Math.round(y)}px` })
          }
        })
      })
    }
    const observer = new MutationObserver(() => {
      if (!frame) {
        frame = requestAnimationFrame(() => {
          frame = 0
          locate()
        })
      }
    })
    observer.observe(document.body, { childList: true, subtree: true })
    locate()
    return () => {
      revision = revision + 1
      observer.disconnect()
      cancelAnimationFrame(frame)
      stop?.()
    }
  }, [selector, alternate])

  const action =
    'rounded-md px-2 py-1 text-xs font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring'
  return createPortal(
    <>
      <div
        ref={ring}
        aria-hidden
        className="pointer-events-none fixed z-[1000] rounded-lg ring-1 ring-foreground/25"
      />
      <div
        ref={card}
        role="region"
        aria-label={t('quickTips.modal.title', 'Quick tips')}
        data-quick-tips=""
        className="scrollbar-sleek fixed z-[1001] max-h-[calc(100vh-20px)] w-[286px] max-w-[calc(100vw-20px)] overflow-y-auto rounded-xl bg-popover p-3 text-[13px] leading-[18px] text-popover-foreground shadow-lg ring-1 ring-foreground/10"
      >
        <div aria-live="polite" aria-atomic="true">
          <div className="flex items-center justify-between gap-2">
            <strong className="font-semibold">{title}</strong>
            <span className="shrink-0 text-xs text-muted-foreground">
              {t('components.native-chat.question.stepOf', '{{value0}} of {{value1}}', {
                value0: index + 1,
                value1: steps.length
              })}
            </span>
          </div>
          <p className="mt-1">{description}</p>
          <p className="mt-1.5 text-xs leading-4 text-muted-foreground">
            {t('auto.components.settings.RepositoryHooksSection.175daba180', 'Example')} · {example}
          </p>
        </div>
        <div className="mt-2.5 flex items-center gap-1">
          <button
            type="button"
            className={`${action} -ml-2 mr-auto text-muted-foreground`}
            onClick={close}
          >
            {t(
              'auto.components.contextual.tours.ContextualTourOverlaySurface.4f86e2a10b',
              'Skip tour'
            )}
          </button>
          {(index > 0 || more) && (
            <button
              type="button"
              className={action}
              onClick={() => {
                if (index > 0) {
                  setIndex(index - 1)
                } else {
                  setMore(false)
                  setIndex(chatTips.length - 1)
                }
              }}
            >
              {t('components.native-chat.question.back', 'Back')}
            </button>
          )}
          {last && !more && (
            <button
              type="button"
              className={action}
              onClick={() => {
                setMore(true)
                setIndex(0)
              }}
            >
              {t('appRail.more', 'More')}
            </button>
          )}
          <button
            type="button"
            className="rounded-md bg-foreground px-3 py-1 text-xs font-medium text-background hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => (last ? close() : setIndex(index + 1))}
          >
            {last
              ? t('components.bots.toolSignIn.finish', 'Finish')
              : t('components.native-chat.question.next', 'Next')}
          </button>
        </div>
      </div>
    </>,
    document.body
  )
}
