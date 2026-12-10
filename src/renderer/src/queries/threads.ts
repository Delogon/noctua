import { useEffect } from 'react'
import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult
} from '@tanstack/react-query'
import { invoke, onPush } from '@renderer/lib/ipc'
import type { InvokeOutput } from '@shared/ipc-contract'
import type { AiCategory } from '@shared/types'
import { createCoalescer } from '@shared/coalesce'
import { setAfterArchiveCommit } from '@renderer/stores/paper'

/** One push event folded into the shared invalidation batch. */
export interface ThreadInvalidationItem {
  threadKeys: string[]
  annotated: boolean
}

/**
 * Folds a burst of push events into the single set of invalidations one flush
 * needs: unique thread keys plus whether any AI annotation arrived. Pure, so the
 * batching contract stays testable without React.
 */
export function mergeThreadInvalidations(batches: readonly ThreadInvalidationItem[]): {
  threadKeys: string[]
  annotated: boolean
} {
  const threadKeys = new Set<string>()
  let annotated = false
  for (const batch of batches) {
    for (const key of batch.threadKeys) threadKeys.add(key)
    annotated ||= batch.annotated
  }
  return { threadKeys: [...threadKeys], annotated }
}

/**
 * Invalidates thread lists, counts, folders and open threads on push events
 * from sync/AI.
 *
 * One coalescer for both sources: a burst of `messages:changed` events and the
 * `ai:annotated` events that follow them otherwise invalidate the same 300-row
 * list separately, so a single triage pass refetched and re-rendered the list
 * several times. One flush per window keeps the same visible behavior (the list
 * and the open thread update right after the burst) at a fraction of the work.
 */
export function useThreadInvalidation(): void {
  const queryClient = useQueryClient()
  useEffect(() => {
    setAfterArchiveCommit(() => queryClient.refetchQueries({ queryKey: ['threads'] }))
    const changed = createCoalescer<ThreadInvalidationItem>(
      (batches) => {
        void queryClient.invalidateQueries({ queryKey: ['threads'] })
        void queryClient.invalidateQueries({ queryKey: ['mboxCounts'] })
        void queryClient.invalidateQueries({ queryKey: ['folders'] })
        const { threadKeys, annotated } = mergeThreadInvalidations(batches)
        for (const key of threadKeys) {
          void queryClient.invalidateQueries({ queryKey: ['thread', key] })
        }
        if (annotated) {
          void queryClient.invalidateQueries({ queryKey: ['ai', 'usage'] })
          void queryClient.invalidateQueries({ queryKey: ['ai', 'decisions'] })
        }
      },
      { delayMs: 250, maxWaitMs: 1000 }
    )
    const offChanged = onPush('messages:changed', ({ threadKeys }) =>
      changed.add({ threadKeys, annotated: false })
    )
    // One ai:annotated per triaged mail: batch them while the queue drains
    const offAnnotated = onPush('ai:annotated', () =>
      changed.add({ threadKeys: [], annotated: true })
    )
    return () => {
      setAfterArchiveCommit(null)
      offChanged()
      offAnnotated()
      changed.cancel()
    }
  }, [queryClient])
}

export function useThreads(
  accountId: number | null,
  mbox: 'inbox' | 'sent' | 'spam',
  folderId: number | null = null
): UseQueryResult<InvokeOutput<'threads:list'>['threads']> {
  return useQuery({
    queryKey: ['threads', accountId, mbox, folderId],
    queryFn: () =>
      invoke('threads:list', {
        limit: 300,
        accountId: accountId ?? undefined,
        mbox,
        folderId: folderId ?? undefined
      }),
    select: (data) => data.threads,
    staleTime: 5_000
  })
}

export function useOverrideCategory(): UseMutationResult<
  InvokeOutput<'ai:overrideCategory'>,
  Error,
  { threadKey: string; category: AiCategory | null }
> {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { threadKey: string; category: AiCategory | null }) =>
      invoke('ai:overrideCategory', input),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['threads'] })
  })
}

export function useThread(
  threadKey: string | null
): UseQueryResult<InvokeOutput<'threads:get'>['messages']> {
  return useQuery({
    queryKey: ['thread', threadKey],
    queryFn: () => invoke('threads:get', { threadKey: threadKey! }),
    select: (data) => data.messages,
    enabled: threadKey !== null
  })
}

export function useMboxCounts(
  accountId: number | null
): UseQueryResult<InvokeOutput<'threads:mboxCounts'>> {
  return useQuery({
    queryKey: ['mboxCounts', accountId],
    queryFn: () => invoke('threads:mboxCounts', { accountId: accountId ?? undefined }),
    staleTime: 10_000
  })
}

/** Folder tree of all accounts (fully synced folders only). */
export function useFolders(
  enabled = true
): UseQueryResult<InvokeOutput<'folders:list'>['folders']> {
  return useQuery({
    queryKey: ['folders'],
    queryFn: () => invoke('folders:list', undefined),
    select: (data) => data.folders,
    staleTime: 10_000,
    enabled
  })
}
