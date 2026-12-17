import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { autoUpdate, computePosition, flip, offset, shift } from '@floating-ui/dom'
import { ArrowRight } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { chatTips, type ChatTipTarget } from './chat-tips'
import './quick-tips.css'

const fallback = '[data-contextual-tour-target="setup-guide-entry"]'
const prompts = '[data-native-chat-starter-prompts]'

function visible(selector: string, root: ParentNode = document): HTMLElement | undefined {
  return Array.from(root.querySelectorAll<HTMLElement>(selector)).find((node) => {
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

function findTarget(control: ChatTipTarget): HTMLElement | undefined {
  if (control === 'home') {
    return visible('[data-activity-item-id="bot-activity"]')
  }
  const { activeGroupIdByWorktree, activeWorktreeId } = useAppStore.getState()
  const group = activeWorktreeId && activeGroupIdByWorktree[activeWorktreeId]
  if (control === 'newChat') {
    const strip = group && visible(`[data-tab-group-strip-id="${CSS.escape(group)}"]`)
    return visible(
      '[data-chat-tab-strip-add], [data-contextual-tour-target="tab-create-menu"]',
      strip || document
    )
  }
  const body = group && visible(`[data-tab-group-body-id="${CSS.escape(group)}"]`)
  const editor = document.activeElement?.closest('[data-native-chat-root]')
  const composer = visible('.native-chat-composer-card', editor || body || document)
  return control === 'model' && composer
    ? visible('[data-size="composer-model"], [data-agent-launch-picker-trigger]', composer)
    : composer
}

function watchTip(tip: HTMLElement, control: ChatTipTarget): () => void {
  let stop: (() => void) | undefined
  let current: HTMLElement | undefined
  let revision = 0
  let frame = 0
  const locate = (): void => {
    const target = findTarget(control)
    const anchor = target ?? visible(fallback)
    if (current === anchor && stop) {
      return
    }
    stop?.()
    current = anchor
    revision++
    if (!anchor) {
      Object.assign(tip.style, { left: '12px', top: '64px', visibility: 'visible' })
      return
    }
    target?.setAttribute('data-quick-tip-target', '')
    const composer = anchor.closest('.native-chat-composer-card')
    const update = autoUpdate(anchor, tip, () => {
      const version = ++revision
      const starters = composer?.parentElement?.querySelector(prompts)
      // When a prompt would run under the popover, reserve the entire list above the editor.
      const bounds = composer?.getBoundingClientRect()
      const beside =
        bounds &&
        starters &&
        Array.from(starters.querySelectorAll('button')).every(
          (row) => row.getBoundingClientRect().right + tip.offsetWidth + 20 <= bounds.right
        )
      const reference = composer && starters && !beside ? starters : (composer ?? anchor)
      void computePosition(reference, tip, {
        strategy: 'fixed',
        placement: composer
          ? 'top-end'
          : anchor.getBoundingClientRect().top < 70
            ? 'bottom'
            : 'right',
        middleware: [offset(14), flip({ padding: 12 }), shift({ padding: 12, crossAxis: true })]
      }).then(({ x, y }) => {
        if (version === revision) {
          Object.assign(tip.style, {
            left: `${Math.round(x)}px`,
            top: `${Math.round(y)}px`,
            visibility: 'visible'
          })
        }
      })
    })
    stop = () => {
      update()
      target?.removeAttribute('data-quick-tip-target')
    }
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
    revision++
    observer.disconnect()
    cancelAnimationFrame(frame)
    stop?.()
  }
}

export function QuickTipsTour(): React.JSX.Element {
  const t = useTranslate()
  const [index, setIndex] = useState(0)
  const steps = chatTips(t)
  const { title, description, target } = steps[index]
  const last = index === steps.length - 1
  const card = useRef<HTMLDivElement>(null)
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
      if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing) {
        event.preventDefault()
        close()
      }
    }
    const startDraft = (event: Event): void => {
      if (
        event.target instanceof Element &&
        event.target.closest(
          event.type === 'click' ? `${prompts} button` : '[data-native-chat-prompt-editor]'
        )
      ) {
        close()
      }
    }
    window.addEventListener('keydown', escape, true)
    window.addEventListener('input', startDraft, true)
    window.addEventListener('click', startDraft, true)
    return () => {
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('input', startDraft, true)
      window.removeEventListener('click', startDraft, true)
    }
  }, [close])

  useLayoutEffect(() => {
    return card.current ? watchTip(card.current, target) : undefined
  }, [target])

  const action =
    'rounded-md px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring'
  return createPortal(
    <div
      ref={card}
      role="region"
      aria-label={t('quickTips.modal.title', 'Quick tips')}
      data-quick-tips=""
      className="scrollbar-sleek invisible fixed z-[1001] max-h-[calc(100vh-24px)] w-[282px] max-w-[calc(100vw-24px)] overflow-y-auto rounded-xl border border-foreground/10 bg-popover/95 px-4 pt-3.5 pb-3 text-[13px] leading-[19px] text-popover-foreground shadow-md backdrop-blur-xl"
      onMouseDown={(event) => event.preventDefault()}
    >
      <div aria-live="polite" aria-atomic="true">
        <span className="sr-only">
          {t('components.native-chat.question.stepOf', '{{value0}} of {{value1}}', {
            value0: index + 1,
            value1: steps.length
          })}
        </span>
        <strong className="font-semibold">{title}</strong>
        <p className="mt-1 text-muted-foreground">{description}</p>
      </div>
      <div className="mt-3 flex items-center gap-1">
        <div aria-hidden className="mr-auto flex gap-1">
          {steps.map((step, n) => (
            <span
              key={step.target}
              className={
                n === index
                  ? 'h-1.5 w-3.5 rounded-full bg-theme-accent'
                  : 'size-1.5 rounded-full bg-foreground/20'
              }
            />
          ))}
        </div>
        <button type="button" className={action} onClick={close}>
          {t('quickTips.chat.skip', 'Skip')}
        </button>
        {index > 0 && (
          <button type="button" className={action} onClick={() => setIndex(index - 1)}>
            {t('components.native-chat.question.back', 'Back')}
          </button>
        )}
        <button
          type="button"
          className="flex items-center gap-1 rounded-md bg-theme-accent/10 px-2.5 py-1 text-xs font-medium text-theme-accent hover:bg-theme-accent/15 focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => (last ? close() : setIndex(index + 1))}
        >
          {last
            ? t('quickTips.chat.done', 'Done')
            : t('components.native-chat.question.next', 'Next')}
          {!last && <ArrowRight aria-hidden className="size-3.5" />}
        </button>
      </div>
    </div>,
    document.body
  )
}
