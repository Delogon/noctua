// Local fonts (CSP-safe, bundled): editorial serif + grotesque + mono
import '@fontsource/newsreader/400.css'
import '@fontsource/newsreader/500.css'
import '@fontsource/newsreader/600.css'
import '@fontsource/newsreader/400-italic.css'
import '@fontsource/newsreader/500-italic.css'
import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource/ibm-plex-mono/500.css'
import '@fontsource/ibm-plex-mono/600.css'
import './styles/paper.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import App from './App'
import { AppLockGate } from './components/AppLockGate'
import { startLongTaskObserver } from './lib/diagnostics'
import { foregroundPerf, registerQueryCacheProbe } from './lib/foreground-perf'
import { configureBudgetReporting } from './lib/perf-budget'

startLongTaskObserver()
configureBudgetReporting()
foregroundPerf.markBoot()

const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error, query) => console.error('[query]', query.queryKey, error)
  }),
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false
    }
  }
})

registerQueryCacheProbe((queryKey) => {
  const state = queryClient.getQueryState(queryKey)
  return state?.status === 'success' && state.data !== undefined
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AppLockGate>
        <App />
      </AppLockGate>
    </QueryClientProvider>
  </StrictMode>
)
