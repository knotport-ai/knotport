import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'

export function compactGatewayText(value: string, maxLength: number): string {
  return sliceAtCodeUnitLimit(
    value
      .replaceAll(/\p{Cc}+/gu, ' ')
      .replaceAll(/\s+/g, ' ')
      .trim(),
    maxLength
  )
}
