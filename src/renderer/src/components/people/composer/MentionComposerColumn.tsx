import { createContext, useContext, useState, type HTMLAttributes } from 'react'

const Composing = createContext(false)

export function useMentionComposition(): boolean {
  return useContext(Composing)
}

/** Both the rich editor and the textareas bubble composition events here.
 * Keep the IME in charge of suggestions without hiding approvals or notices. */
export function MentionComposerColumn({
  children,
  ...props
}: HTMLAttributes<HTMLDivElement>): React.JSX.Element {
  const [active, setActive] = useState(false)
  return (
    <div
      {...props}
      onCompositionStartCapture={() => setActive(true)}
      onCompositionEndCapture={() => setActive(false)}
      onBlurCapture={() => setActive(false)}
    >
      <Composing.Provider value={active}>{children}</Composing.Provider>
    </div>
  )
}
