import { useEffect } from 'react'
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { invoke, onPush } from '@renderer/lib/ipc'
import type { InvokeOutput } from '@shared/ipc-contract'
import { createCoalescer } from '@shared/coalesce'

export function useTaskInvalidation(): void {
  const queryClient = useQueryClient()
  useEffect(() => {
    const invalidate = (): void => {
      void queryClient.invalidateQueries({ queryKey: ['tasks'] })
    }
    // Every task mutation pushes tasks:changed from the main process — so the
    // toggle is visible everywhere immediately, no matter where the invoke comes from.
    // Annotation pushes can arrive once per message during triage. Task edits
    // remain immediate; annotation-driven refreshes share the thread window.
    const annotations = createCoalescer<void>(invalidate, { delayMs: 250, maxWaitMs: 1000 })
    const offAnnotated = onPush('ai:annotated', () => annotations.add())
    const offChanged = onPush('tasks:changed', invalidate)
    return () => {
      offAnnotated()
      offChanged()
      annotations.cancel()
    }
  }, [queryClient])
}

export function useTasks(status: 'open' | 'done'): UseQueryResult<InvokeOutput<'tasks:list'>> {
  return useQuery({
    queryKey: ['tasks', status],
    queryFn: () => invoke('tasks:list', { status }),
    staleTime: 5_000
  })
}

/** Selected CalDAV task list + selectable lists (Phase 3.2). */
export function useTasksSyncSettings(): UseQueryResult<InvokeOutput<'tasks:sync:get'>> {
  const queryClient = useQueryClient()
  useEffect(
    () =>
      onPush('calendar:changed', () => {
        void queryClient.invalidateQueries({ queryKey: ['tasks', 'sync'] })
      }),
    [queryClient]
  )
  return useQuery({
    queryKey: ['tasks', 'sync'],
    queryFn: () => invoke('tasks:sync:get', undefined),
    staleTime: 5_000
  })
}
