import { app, BrowserWindow, dialog } from 'electron'
import { basename, join } from 'node:path'
import type { IpcHandlers } from '@shared/ipc-contract'
import type { systemInvokeContract } from '@shared/ipc/system'
import { stripTrackingParams } from '@shared/link-check'
import {
  assertSecretKey,
  assertSettingReadable,
  assertSettingValue,
  assertSettingWritable
} from '@shared/settings-keys'
import { embeddingIndexer, isEmbeddingModelCached } from '../../ai/embeddings'
import { getTaskProfileId, listProfiles } from '../../ai/providers/registry'
import { aiQueue } from '../../ai/queue'
import { hasSecret, setSecret } from '../../auth/secrets'
import { installDownloadedUpdate } from '../../auto-update'
import { listAccounts as listCalendarAccounts } from '../../calendar/service'
import { getDb, getSetting, setSetting } from '../../db'
import { metrics } from '../../diagnostics/metrics'
import { diagnostics } from '../../diagnostics/service'
import { refreshAppMenu } from '../../menu'
import { buildNetworkConnections } from '../../network-connections'
import { getOrgConfig, productName, resolveUpdateFeed } from '../../org-config'
import { encryptionRequired, keyserverHost, managedSettingKeys } from '../../org-policy'
import { configuredKeyLookup } from '../../pgp/lookup'
import { isLocalOnly, setLocalOnly } from '../../privacy'
import { ensureStartupStage, reportInboxUsable } from '../../startup/stages'
import { syncEngine } from '../../sync/engine'
import { automaticChecksAllowed, checkForUpdates } from '../../updates'
import { openExternalSafe } from '../../util/links'
import { trafficLightPosition } from '../../window-chrome'

export type SystemHandlers = Pick<IpcHandlers, keyof typeof systemInvokeContract>

export const systemHandlers: SystemHandlers = {
  'app:version': () => ({
    app: app.getVersion(),
    electron: process.versions.electron,
    node: process.versions.node
  }),

  // Tracking parameters (utm_*, fbclid, …) are stripped by default before the
  // link leaves the app; only an explicit '0' keeps them.
  'app:openExternal': ({ url }) => ({
    ok: openExternalSafe(
      getSetting('privacy.stripLinkTracking') === '0' ? url : stripTrackingParams(url)
    )
  }),

  'app:setWindowChrome': ({ layout }) => {
    if (process.platform === 'darwin') {
      for (const win of BrowserWindow.getAllWindows()) {
        win.setWindowButtonPosition(trafficLightPosition(layout))
      }
    }
    return { ok: true }
  },

  // Startup milestone (functional, not telemetry): releases the staged
  // background starts. One-shot in main; extra signals are ignored there.
  'startup:inboxUsable': ({ reason }) => {
    metrics.count(`startup.renderer.inboxUsable.${reason}`)
    return { accepted: reportInboxUsable() }
  },

  // Allowlist enforced again here (not only in the zod schema): OAuth client
  // configuration and other secrets stay out of the renderer's reach.
  'settings:get': ({ key }) => {
    assertSettingReadable(key)
    return { value: getSetting(key) }
  },

  // Batch variant for the startup preferences: same allowlist, checked per key.
  'settings:getMany': ({ keys }) => {
    const values: Record<string, string | null> = {}
    for (const key of keys) {
      assertSettingReadable(key)
      values[key] = getSetting(key)
    }
    return { values }
  },

  'settings:set': ({ key, value }) => {
    assertSettingWritable(key)
    // Fixed by the organization (org config `encryption.enforce`)
    if (managedSettingKeys().includes(key)) throw new Error('Von deiner Organisation festgelegt')
    assertSettingValue(key, value)
    setSetting(key, value)
    // The native menu speaks the UI language
    if (key === 'ui.language') refreshAppMenu()
    return { ok: true }
  },

  'secrets:set': ({ key, value }) => {
    assertSecretKey(key)
    setSecret(key, value)
    // Changed account credentials end needs-reauth (syncer re-reads)
    void syncEngine
      .credentialsChanged(key)
      .catch((error) => console.warn('[sync] credentialsChanged:', error))
    return { ok: true }
  },

  'secrets:exists': ({ key }) => {
    assertSecretKey(key)
    return { exists: hasSecret(key) }
  },

  'diagnostics:status': () => diagnostics.status(),
  'diagnostics:setEnabled': ({ enabled }) => {
    diagnostics.setEnabled(enabled)
    return { ok: true as const }
  },
  'diagnostics:benchmark': () => diagnostics.benchmark(),
  'diagnostics:export': async ({ renderer, withBenchmark }) => {
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')
    const { canceled, filePath } = await dialog.showSaveDialog({
      defaultPath: join(app.getPath('downloads'), `noctua-diagnostics-${stamp}.zip`),
      filters: [{ name: 'ZIP', extensions: ['zip'] }],
      securityScopedBookmarks: false
    })
    if (canceled || !filePath) return { saved: false, fileName: null, bytes: 0 }
    const bytes = await diagnostics.exportZip(filePath, renderer, withBenchmark)
    return { saved: true, fileName: basename(filePath), bytes }
  },
  'diagnostics:clear': () => {
    diagnostics.clear()
    return { ok: true as const }
  },
  'diagnostics:reportRenderer': (renderer) => {
    diagnostics.setRendererSnapshot(renderer)
    return { ok: true as const }
  },
  'diagnostics:budgetSample': (sample) => {
    diagnostics.recordBudgetSample(sample)
    return { ok: true as const }
  },

  'privacy:getLocalOnly': () => ({ localOnly: isLocalOnly() }),
  'privacy:setLocalOnly': ({ localOnly }) => {
    setLocalOnly(localOnly)
    if (!localOnly) {
      // Restart what was paused: triage and embedding indexing
      // (user-invoked: start the AI stage now instead of waiting for the signal)
      ensureStartupStage('ai')
      aiQueue.kick()
      embeddingIndexer.kick()
    }
    return { localOnly: isLocalOnly() }
  },

  'privacy:networkConnections': () => {
    const accounts = (
      getDb()
        .prepare('SELECT email, credential_type, imap_host, smtp_host FROM accounts ORDER BY id')
        .all() as Array<{
        email: string
        credential_type: string
        imap_host: string
        smtp_host: string
      }>
    ).map((a) => ({
      email: a.email,
      credentialType: a.credential_type,
      imapHost: a.imap_host,
      smtpHost: a.smtp_host
    }))
    const localOnly = isLocalOnly()
    return {
      localOnly,
      connections: buildNetworkConnections({
        accounts,
        profiles: listProfiles(),
        taskProfiles: {
          triage: getTaskProfileId('triage'),
          draft: getTaskProfileId('draft'),
          stt: getTaskProfileId('stt'),
          decision: getTaskProfileId('decision')
        },
        calendarAccounts: listCalendarAccounts().map((c) => ({
          name: c.name,
          serverUrl: c.serverUrl
        })),
        localOnly,
        feed: resolveUpdateFeed(),
        autoUpdates: automaticChecksAllowed(),
        embeddingsCached: isEmbeddingModelCached(),
        keyLookup: configuredKeyLookup(),
        keyserver: keyserverHost()
      })
    }
  },

  'org:info': () => {
    const org = getOrgConfig()
    return {
      productName: productName(),
      hideOpenRouterOnboarding: org?.hideOpenRouterOnboarding === true,
      managedSettings: managedSettingKeys(),
      requireEncryption: encryptionRequired(),
      edition: org ? ('organisation' as const) : ('upstream' as const)
    }
  },

  'updates:checkNow': () => checkForUpdates({ manual: true }),
  'updates:install': () => ({ ok: installDownloadedUpdate() })
}
