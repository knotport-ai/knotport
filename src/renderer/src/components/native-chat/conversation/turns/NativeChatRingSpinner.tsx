import { SpinnerFrame } from '@/components/ui/LoadingSpinner'

/** A thin ring in the transcript's 16px icon slot: a pale track with one turning stroke. */
export function NativeChatRingSpinner(): React.JSX.Element {
  return (
    <span
      className="flex size-4 shrink-0 items-center justify-center"
      data-native-chat-ring-spinner
    >
      <SpinnerFrame className="size-3.5">
        <svg viewBox="0 0 14 14" fill="none" stroke="currentColor" className="block size-full">
          <circle cx="7" cy="7" r="6" strokeWidth="1.5" className="opacity-20" />
          <path d="M7 1a6 6 0 0 1 6 6" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </SpinnerFrame>
    </span>
  )
}
