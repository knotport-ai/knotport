// Props comparison for the memoized transcript row.
import { isValidElement } from 'react'

type RowPresentationProps = {
  person: { name: string; face: object }
  customAvatar?: React.ReactNode
  senderAvatarDescriptor?: object
}

function shallowEqualObjects(a: object | null | undefined, b: object | null | undefined): boolean {
  if (a === b) {
    return true
  }
  if (!a || !b) {
    return false
  }
  const aKeys = Object.keys(a)
  return (
    aKeys.length === Object.keys(b).length &&
    aKeys.every((key) => Object.is(Reflect.get(a, key), Reflect.get(b, key)))
  )
}

function sameAvatarElement(a: React.ReactNode, b: React.ReactNode): boolean {
  if (a === b) {
    return true
  }
  if (!isValidElement<object>(a) || !isValidElement<object>(b)) {
    return false
  }
  return a.type === b.type && a.key === b.key && shallowEqualObjects(a.props, b.props)
}

// Lists rebuild `person`, `customAvatar` and `senderAvatarDescriptor` on every render, so compare
// those by content; everything else (the message itself included) by identity.
export function sameMessageRowProps<P extends RowPresentationProps>(prev: P, next: P): boolean {
  const keys = Object.keys(next)
  if (keys.length !== Object.keys(prev).length) {
    return false
  }
  return keys.every((key) => {
    switch (key) {
      case 'person':
        return (
          prev.person.name === next.person.name &&
          shallowEqualObjects(prev.person.face, next.person.face)
        )
      case 'customAvatar':
        return sameAvatarElement(prev.customAvatar, next.customAvatar)
      case 'senderAvatarDescriptor':
        return shallowEqualObjects(prev.senderAvatarDescriptor, next.senderAvatarDescriptor)
      default:
        return Object.is(Reflect.get(prev, key), Reflect.get(next, key))
    }
  })
}
