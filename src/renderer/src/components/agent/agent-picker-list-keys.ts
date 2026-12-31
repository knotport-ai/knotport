/**
 * Whether a key pressed on `target` is for the model list: only the search field and the list itself
 * drive it. Everything else in the picker keeps its own keys, and so does a menu opened from it, whose
 * events React still sends through the picker.
 */
export function drivesModelList(target: EventTarget): boolean {
  return target instanceof Element && target.matches('[cmdk-input], [cmdk-list]')
}
