import { useEffect, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'

// Windowed rendering for the mail list (@tanstack/react-virtual).
//
// Measured reason (see test/local/out/MAIL-LIST-RENDER-REPORT.md): the list
// renders up to 300 threads (`threads:list` limit). Mounting them cost ~44 ms of
// the first inbox paint versus ~14 ms with nine rows, and every folder switch
// re-rendered all 300 rows (~38 ms p95 click-to-paint). Only ~14 rows fit the
// column, so only those stay in the DOM.
//
// Behavior this must not lose (preserved here and by the caller):
// - variable row heights: every row is measured after mount (measureElement),
//   the estimate is only a placeholder before the first measurement, so AI
//   summary lines, chips and long subjects keep their natural height without
//   gaps or overlap;
// - keyboard roving selection and scroll-to-selected: `selectedIndex` is kept in
//   view — scrollIntoView when the row is mounted, otherwise scrollToIndex;
// - screen reader semantics: role=list/listitem plus aria-posinset/aria-setsize
//   describe the whole list, not just the windowed rows.
//
// Structure: the outer component owns the scrolling box and only mounts the
// windowed list once that box exists, so the virtualizer is created with a
// stable, non-null scroll element and observes it from its first layout pass.

interface WindowedRowsProps<T> {
  scrollElement: HTMLDivElement
  items: readonly T[]
  itemKey: (item: T) => string
  ariaLabel: string
  estimateSize: number
  overscan: number
  selectedIndex: number | null
  renderItem: (item: T, index: number) => React.ReactNode
}

function WindowedRows<T>({
  scrollElement,
  items,
  itemKey,
  ariaLabel,
  estimateSize,
  overscan,
  selectedIndex,
  renderItem
}: WindowedRowsProps<T>): React.JSX.Element {
  // The virtualizer instance is the library's own mutable object; the React
  // Compiler cannot memoize it, and it must not try to.
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollElement,
    estimateSize: () => estimateSize,
    overscan,
    initialOffset: () => scrollElement.scrollTop,
    getItemKey: (index) => {
      const item = items[index]
      return item === undefined ? index : itemKey(item)
    }
  })

  useEffect(() => {
    if (selectedIndex === null || selectedIndex < 0 || selectedIndex >= items.length) return
    let cancelled = false
    let frame = 0
    // The selected row is not necessarily mounted: scroll by index and confirm
    // on the next frame. 'auto' is a no-op when the row is already visible, so
    // ordinary j/k inside the window never moves the list.
    const selectedRow = (): Element | null => scrollElement.querySelector('[data-selected="true"]')
    const mountedRow = selectedRow()
    if (mountedRow) {
      mountedRow.scrollIntoView({ block: 'nearest' })
      return
    }
    virtualizer.scrollToIndex(selectedIndex, { align: 'auto' })
    frame = requestAnimationFrame(() => {
      if (cancelled) return
      const row = selectedRow()
      if (row) row.scrollIntoView({ block: 'nearest' })
      else virtualizer.scrollToIndex(selectedIndex, { align: 'center' })
    })
    return () => {
      cancelled = true
      if (frame) cancelAnimationFrame(frame)
    }
  }, [selectedIndex, items.length, scrollElement, virtualizer])

  return (
    <div
      role="list"
      aria-label={ariaLabel}
      style={{ height: virtualizer.getTotalSize(), position: 'relative', width: '100%' }}
    >
      {virtualizer.getVirtualItems().map((row) => {
        const item = items[row.index]
        if (item === undefined) return null
        return (
          <div
            key={row.key}
            data-index={row.index}
            ref={virtualizer.measureElement}
            role="listitem"
            aria-posinset={row.index + 1}
            aria-setsize={items.length}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              transform: `translateY(${row.start}px)`
            }}
          >
            {renderItem(item, row.index)}
          </div>
        )
      })}
    </div>
  )
}

export interface VirtualRowListProps<T> {
  items: readonly T[]
  itemKey: (item: T) => string
  ariaLabel: string
  /** Classes for the scrolling column (overflow box). */
  scrollClassName?: string
  /** Rendered instead of the list when there is nothing to show. */
  emptyState?: React.ReactNode
  /** Initial height guess per row, replaced by the measured height. */
  estimateSize?: number
  overscan?: number
  /** Index of the selected item — kept visible when it changes. */
  selectedIndex?: number | null
  renderItem: (item: T, index: number) => React.ReactNode
}

export function VirtualRowList<T>({
  items,
  itemKey,
  ariaLabel,
  scrollClassName = 'min-h-0 flex-1 overflow-y-auto',
  emptyState = null,
  estimateSize = 50,
  overscan = 8,
  selectedIndex = null,
  renderItem
}: VirtualRowListProps<T>): React.JSX.Element {
  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(null)
  return (
    <div ref={setScrollElement} className={scrollClassName} data-mail-list-scroll>
      {scrollElement !== null && items.length > 0 ? (
        <WindowedRows
          scrollElement={scrollElement}
          items={items}
          itemKey={itemKey}
          ariaLabel={ariaLabel}
          estimateSize={estimateSize}
          overscan={overscan}
          selectedIndex={selectedIndex}
          renderItem={renderItem}
        />
      ) : (
        emptyState
      )}
    </div>
  )
}
