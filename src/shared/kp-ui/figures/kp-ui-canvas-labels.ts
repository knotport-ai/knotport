/** A rectangle in the drawing's pixels. */
export type KpUiLabelBox = {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

const GAP = 3
const FURTHEST = 60

function crosses(a: KpUiLabelBox, b: KpUiLabelBox): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}

/**
 * How far each label moves up or down so that none covers a handle or a label before it. One with
 * no free place nearby stays where it was written.
 */
export function placeKpUiLabels(
  labels: readonly KpUiLabelBox[],
  obstacles: readonly KpUiLabelBox[],
  height: number
): number[] {
  const taken = [...obstacles]
  return labels.map((label) => {
    const at = (shift: number): KpUiLabelBox => ({ ...label, y: label.y + shift })
    const free = (shift: number): boolean =>
      at(shift).y >= 0 &&
      label.y + shift + label.h <= height &&
      !taken.some((box) => crosses(at(shift), box))
    // The places right above and below whatever is in the way, nearest first.
    const shift =
      [
        0,
        ...taken.flatMap((box) => [box.y - GAP - label.h - label.y, box.y + box.h + GAP - label.y])
      ]
        .filter((candidate) => Math.abs(candidate) <= FURTHEST)
        .toSorted((a, b) => Math.abs(a) - Math.abs(b))
        .find(free) ?? 0
    taken.push(at(shift))
    return shift
  })
}
