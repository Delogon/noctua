import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import { invoke } from '@renderer/lib/ipc'
import type { InvokeOutput } from '@shared/ipc-contract'

// CardDAV contacts of a calendar account (Phase 3.1): status + address books.

export function useDavContacts(
  accountId: number
): UseQueryResult<InvokeOutput<'contacts:dav:status'>> {
  return useQuery({
    queryKey: ['contacts', 'dav', accountId],
    queryFn: () => invoke('contacts:dav:status', { accountId })
  })
}
