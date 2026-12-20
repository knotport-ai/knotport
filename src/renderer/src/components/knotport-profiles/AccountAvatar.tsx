import { cn } from '@/lib/class-names'
import { generatedAvatar } from '../../../../shared/avatars/generated-avatar'
import type { AvatarDescriptor } from '../../../../shared/conversations/people'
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
