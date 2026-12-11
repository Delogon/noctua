import { useEffect, useRef, type CSSProperties, type RefObject } from 'react'
import { contrastOn } from '@shared/types'

export function clampIndex(index: number, length: number): number {
  return Math.max(0, Math.min(length - 1, index))
}

export function nextSelectionIndex(currentIndex: number, delta: number, length: number): number {
  if (length <= 0) return -1
  return clampIndex((currentIndex === -1 ? 0 : currentIndex) + delta, length)
}

/** Badge in the account color (pastel) with contrasting text. */
export function badgeStyle(color: string): CSSProperties {
  return {
    width: 13,
    height: 13,
    flex: 'none',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    boxSizing: 'border-box',
    font: '600 var(--fs-xs) var(--mono)',
    background: color,
    color: contrastOn(color),
    border: '1px solid color-mix(in oklab, ' + color + ' 60%, var(--ink))'
  }
}

export function useScrollToSelected(dep: unknown): RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.querySelector('[data-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [dep])
  return ref
}

export function usePaperMove(onMove: (delta: number) => void): void {
  const onMoveRef = useRef(onMove)
  useEffect(() => {
    onMoveRef.current = onMove
  })
  useEffect(() => {
    const handler = (e: Event): void => onMoveRef.current((e as CustomEvent<number>).detail)
    window.addEventListener('paper:move', handler)
    return () => window.removeEventListener('paper:move', handler)
  }, [])
}
