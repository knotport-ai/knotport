import { useState } from 'react'
import { useKpUiBlockScope } from './kp-ui-block-context'

/** Fades in what arrives while the reply is written; what mounts finished just appears. */
export function useKpUiEntrance(): string | undefined {
  const { arriving } = useKpUiBlockScope()
  const [mountedWhileArriving] = useState(arriving)
  return mountedWhileArriving
    ? 'animate-in fade-in duration-200 motion-reduce:animate-none'
    : undefined
}
