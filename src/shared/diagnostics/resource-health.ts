const GIB = 1024 ** 3

export type SwapUsage = {
  totalBytes: number
  usedBytes: number
  elevated: boolean
}

export type VolumeSpace = {
  availableBytes: number
  totalBytes: number
  low: boolean
}

export type HostResourceHealth = {
  swap?: SwapUsage
  systemVolume?: VolumeSpace
}

export function isSwapElevated(usedBytes: number, ramBytes: number): boolean {
  return usedBytes > 16 * GIB || (ramBytes > 0 && usedBytes > ramBytes / 2)
}

export function volumeSpace(
  blockSize: number,
  available: number,
  blocks: number
): VolumeSpace | undefined {
  const availableBytes = blockSize * Math.max(0, available)
  const totalBytes = blockSize * blocks
  if (
    blockSize <= 0 ||
    totalBytes <= 0 ||
    availableBytes > totalBytes ||
    !Number.isSafeInteger(availableBytes) ||
    !Number.isSafeInteger(totalBytes)
  ) {
    return undefined
  }
  return { availableBytes, totalBytes, low: availableBytes < 25 * GIB }
}
