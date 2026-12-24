import React from 'react'
import { Sliders } from '@/components/icons/motion-line-icons'
import { AppRailButton } from '@/components/app-rail/AppRailButton'
import { AppRailIcon } from '@/components/app-rail/AppRailIcon'
import { useTranslate } from '@/i18n/use-translate'

const NO_DESCRIPTIONS: readonly string[] = []

/** The rail's one button above the account. An amber dot joins it only while something waits for the person. */
export function ControlCenterButton({
  attention = false,
  descriptions = NO_DESCRIPTIONS,
  ...props
}: Omit<React.ComponentProps<typeof AppRailButton>, 'itemId' | 'icon' | 'label'> & {
  attention?: boolean
  /** What the panel holds right now, for screen readers. */
  descriptions?: readonly string[]
}): React.JSX.Element {
  const t = useTranslate()
  const descriptionId = React.useId()
  const described = descriptions.join('. ')
  return (
    <>
      <AppRailButton
        {...props}
        itemId="control-center"
        data-control-center-trigger=""
        label={t('controlCenter.title', 'Control center')}
        aria-describedby={described ? descriptionId : undefined}
        // Not data-state: the tooltip around the button owns that attribute.
        className="aria-expanded:bg-worktree-sidebar-foreground/10 aria-expanded:text-foreground"
        icon={
          <>
            <AppRailIcon icon={Sliders} selected={props['aria-expanded'] === true} />
            {attention ? (
              <span
                aria-hidden
                data-control-center-attention=""
                // As far from the button's top as from its side, and clear of the upper slider's knob.
                className="absolute end-1.5 top-1.5 size-1.5 rounded-full bg-annotation-highlight"
              />
            ) : null}
          </>
        }
      />
      {described ? (
        <span id={descriptionId} className="sr-only">
          {described}
        </span>
      ) : null}
    </>
  )
}
