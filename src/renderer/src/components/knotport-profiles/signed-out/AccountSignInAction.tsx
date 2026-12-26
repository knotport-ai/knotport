import { useState } from 'react'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import { KnotportSignInButton, KnotportSignInWaitNotice } from '../KnotportSignInProgress'

/**
 * A button that signs in or creates an account right away, then the browser notice (copy the link, cancel) while
 * the sign-in it started waits. Several surfaces can offer sign-in at once; only the one pressed shows the notice.
 */
export function AccountSignInAction({
  children,
  hint,
  className,
  buttonClassName,
  noticeClassName,
  ...buttonProps
}: Omit<React.ComponentProps<typeof KnotportSignInButton>, 'onStart' | 'onSettled'> & {
  /** Shown under the button until a sign-in starts, such as the methods the browser offers. */
  hint?: React.ReactNode
  buttonClassName?: string
  noticeClassName?: string
}): React.JSX.Element {
  const [started, setStarted] = useState(false)
  const waiting = useAppStore((state) => started && Boolean(state.knotportProfileSignInProgress))
  return (
    <div className={cn('flex flex-col', className)}>
      <KnotportSignInButton
        {...buttonProps}
        className={buttonClassName}
        onStart={() => setStarted(true)}
        onSettled={() => setStarted(false)}
      >
        {children}
      </KnotportSignInButton>
      {waiting ? <KnotportSignInWaitNotice className={noticeClassName} /> : hint}
    </div>
  )
}
