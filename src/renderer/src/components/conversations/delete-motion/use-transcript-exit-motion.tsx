import { Component, useLayoutEffect, useMemo, useState } from 'react'
import { TranscriptExitMotion } from './transcript-exit-motion'

type ProbeProps = {
  motion: TranscriptExitMotion
  transcriptKey: string
  messageIds: readonly string[]
}

/** Only a class component can read the document right before a commit changes it. */
class TranscriptExitProbe extends Component<ProbeProps> {
  getSnapshotBeforeUpdate(previous: ProbeProps): null {
    const { motion, transcriptKey, messageIds } = this.props
    if (previous.transcriptKey === transcriptKey) {
      motion.capture(previous.messageIds, messageIds)
    }
    return null
  }

  // React requires this beside getSnapshotBeforeUpdate. Playing waits for the hook below.
  componentDidUpdate(): void {}

  render(): null {
    return null
  }
}

/**
 * Animates deleted and restored messages in a transcript. Call it after the hooks that settle the
 * scroll position, and render the returned element anywhere in the same component.
 */
export function useTranscriptExitMotion<Message>({
  scrollRef,
  transcriptKey,
  messages,
  messageId,
  remeasureRows
}: {
  scrollRef: React.RefObject<HTMLElement | null>
  transcriptKey: string
  messages: readonly Message[]
  /** Must keep its identity between renders. */
  messageId: (message: Message) => string
  /** For a virtual list: true when it found new row heights and will commit again before painting. */
  remeasureRows?: () => boolean
}): React.JSX.Element {
  const [motion] = useState(() => new TranscriptExitMotion(() => scrollRef.current))
  const messageIds = useMemo(() => messages.map(messageId), [messageId, messages])
  useLayoutEffect(() => {
    motion.settle(remeasureRows)
  })
  useLayoutEffect(() => () => motion.reset(), [motion, transcriptKey])
  return (
    <TranscriptExitProbe motion={motion} transcriptKey={transcriptKey} messageIds={messageIds} />
  )
}
