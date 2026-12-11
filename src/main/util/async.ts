/** Runs `fn` over `items` with at most `concurrency` in-flight promises, preserving input order. */
export async function mapConcurrent<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const limit = Math.max(1, Math.floor(concurrency))
  const results = new Array<R>(items.length)
  let nextIndex = 0
  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async (): Promise<void> => {
      while (nextIndex < items.length) {
        const current = nextIndex++
        results[current] = await fn(items[current], current)
      }
    }
  )
  await Promise.all(workers)
  return results
}
