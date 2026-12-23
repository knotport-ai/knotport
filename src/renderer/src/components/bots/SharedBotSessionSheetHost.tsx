import { lazy, Suspense } from 'react'
import { ModalBoundary } from '@/app-shell/root-surfaces/app-root-surface-boundaries'
import { useSharedBotSessionInspector } from './shared-bot-session-inspector'

const SharedBotSessionSheet = lazy(() => import('./SharedBotSessionSheet'))

/** Mounts the owner's read-only view of a hidden shared session while one is open. */
export function SharedBotSessionSheetHost(): React.JSX.Element | null {
  const open = useSharedBotSessionInspector((s) => s.open !== null)
  return open ? (
    <Suspense fallback={null}>
      <ModalBoundary boundaryId="modal.shared-bot-session" resetKey>
        <SharedBotSessionSheet />
      </ModalBoundary>
    </Suspense>
  ) : null
}
