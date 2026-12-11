import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { onPush } from '@renderer/lib/ipc'

/**
 * Central root listener for push-driven React Query invalidations that would
 * otherwise subscribe per leaf hook consumer (`useAccounts`, `useCalendars`, …).
 */
export function useIpcQueryInvalidation(): void {
  const queryClient = useQueryClient()
  useEffect(() => {
    const offSyncState = onPush('sync:state', () => {
      void queryClient.invalidateQueries({ queryKey: ['accounts'] })
    })
    const offContactsChanged = onPush('contacts:changed', () => {
      void queryClient.invalidateQueries({ queryKey: ['contacts', 'dav'] })
    })
    const offCalendarAccountState = onPush('calendar:accountState', () => {
      void queryClient.invalidateQueries({ queryKey: ['calendar', 'accounts'] })
    })
    const offCalendarChanged = onPush('calendar:changed', () => {
      void queryClient.invalidateQueries({ queryKey: ['calendar', 'accounts'] })
      void queryClient.invalidateQueries({ queryKey: ['tasks', 'sync'] })
    })
    return () => {
      offSyncState()
      offContactsChanged()
      offCalendarAccountState()
      offCalendarChanged()
    }
  }, [queryClient])
}
