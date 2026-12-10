import { describe, expect, it } from 'vitest'
import { clampIndex, nextSelectionIndex } from '@renderer/features/paper/list/list-helpers'

describe('clampIndex', () => {
  it('clamps indices into [0, length - 1]', () => {
    expect(clampIndex(-3, 5)).toBe(0)
    expect(clampIndex(0, 5)).toBe(0)
    expect(clampIndex(2, 5)).toBe(2)
    expect(clampIndex(4, 5)).toBe(4)
    expect(clampIndex(9, 5)).toBe(4)
  })
})

describe('nextSelectionIndex', () => {
  it('returns -1 when the list is empty', () => {
    expect(nextSelectionIndex(-1, 1, 0)).toBe(-1)
    expect(nextSelectionIndex(0, -1, 0)).toBe(-1)
    expect(nextSelectionIndex(2, 1, -2)).toBe(-1)
  })

  it('starts from index 0 when nothing is currently selected', () => {
    expect(nextSelectionIndex(-1, 1, 4)).toBe(1)
    expect(nextSelectionIndex(-1, -1, 4)).toBe(0)
    expect(nextSelectionIndex(-1, 1, 1)).toBe(0)
  })

  it('advances and retreats within bounds', () => {
    expect(nextSelectionIndex(0, -1, 4)).toBe(0)
    expect(nextSelectionIndex(1, 1, 4)).toBe(2)
    expect(nextSelectionIndex(2, -1, 4)).toBe(1)
    expect(nextSelectionIndex(3, 1, 4)).toBe(3)
  })
})
