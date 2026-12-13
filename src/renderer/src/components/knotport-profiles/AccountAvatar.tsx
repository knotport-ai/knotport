import { useMemo } from 'react'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import { generatedAvatar } from '../../../../shared/avatars/generated-avatar'
import type { AvatarDescriptor } from '../../../../shared/conversations/people'
import type { SavedKnotportAccountSummary } from '../../../../shared/knotport-profiles/knotport-profiles'
import { BotAvatarTile } from '../bots/BotAvatar'

export function accountInitialOf(name: string): string {
  return (Array.from(name.trim())[0] ?? '?').toLocaleUpperCase()
}

export function resolveAccountAvatarSrc(
  avatar: AvatarDescriptor | undefined,
  fallbackSeed?: string | null
): string | null {
  if (
    avatar?.source === 'uploaded' &&
    avatar.uploadedAsset.toLowerCase().startsWith('data:image/')
  ) {
    return avatar.uploadedAsset
  }
  if (avatar?.source === 'generated' && avatar.seed.trim()) {
    return generatedAvatar('glass', avatar.seed.trim(), false).src
  }
  const seed = fallbackSeed?.trim()
  if (seed) {
    return generatedAvatar('glass', seed, false).src
  }
  return null
}

export function randomGlassAvatarSeed(): string {
  const bytes = new Uint8Array(10)
  globalThis.crypto.getRandomValues(bytes)
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `glass-${hex}`
}

export function AccountAvatar({
  avatar,
  fallbackSeed,
  name,
  className,
  style
}: {
  avatar?: AvatarDescriptor
  fallbackSeed?: string | null
  name: string
  className?: string
  style?: React.CSSProperties
}): React.JSX.Element {
  const src = resolveAccountAvatarSrc(avatar, fallbackSeed)
  return (
    <BotAvatarTile
      src={src}
      fallback={accountInitialOf(name)}
      className={cn('size-6 text-xs', className)}
      style={style}
    />
  )
}

export function useEffectiveSavedAccounts(options?: {
  activeHandle?: string | null
  activeAvatar?: AvatarDescriptor
}): SavedKnotportAccountSummary[] {
  const saved = useAppStore((s) => s.savedKnotportAccounts)
  const authStatus = useAppStore((s) => s.knotportProfileAuthStatus)
  const activeHandle = options?.activeHandle?.trim().replace(/^@/, '') || undefined
  const activeAvatar = options?.activeAvatar

  return useMemo(() => {
    const cloud = authStatus?.cloud
    const isConnectedOrLapsed =
      authStatus?.state === 'connected' || authStatus?.state === 'reconnect-required'
    if (saved.length === 0) {
      if (!cloud || !isConnectedOrLapsed) {
        return []
      }
      return [
        {
          userId: cloud.userId,
          cloudProfileId: cloud.cloudProfileId,
          email: cloud.email,
          ...(cloud.displayName ? { displayName: cloud.displayName } : {}),
          ...(activeHandle ? { knotportId: activeHandle } : {}),
          avatar: activeAvatar ?? { source: 'generated', style: 'glass', seed: cloud.userId },
          lastActiveAt: cloud.linkedAt,
          isActive: true,
          ...(authStatus?.state === 'reconnect-required' ? { needsReconnect: true } : {})
        }
      ]
    }

    return saved.map((entry) => {
      const isCurrent = Boolean(cloud && entry.userId === cloud.userId && isConnectedOrLapsed)
      if (!isCurrent) {
        return {
          ...entry,
          isActive: false,
          avatar: entry.avatar ?? { source: 'generated', style: 'glass', seed: entry.userId }
        }
      }
      const resolvedHandle =
        activeHandle && (!/^\d{9}$/.test(activeHandle) || !entry.knotportId)
          ? activeHandle
          : entry.knotportId
      return {
        ...entry,
        isActive: true,
        displayName: cloud?.displayName || entry.displayName,
        email: cloud?.email || entry.email,
        knotportId: resolvedHandle,
        avatar: activeAvatar ??
          entry.avatar ?? { source: 'generated', style: 'glass', seed: entry.userId },
        ...(authStatus?.state === 'reconnect-required'
          ? { needsReconnect: true }
          : { needsReconnect: undefined })
      }
    })
  }, [saved, authStatus, activeHandle, activeAvatar])
}
