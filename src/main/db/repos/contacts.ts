export {
  CONTACT_DISPLAY_NAME_SQL,
  CONTACT_INBOX_REBUILD_SQL,
  CONTACT_SENT_REBUILD_SQL,
  extractSentAddresses,
  markContactStatsCleanIfEmpty,
  markContactStatsDirty,
  markContactStatsDirtyForFolder,
  normalizeContactAddr,
  sqliteLower,
  type ContactStatsDelta,
  type ContactStatsReconcileResult,
  type ContactStatsSyncResult
} from './contact-stats-state'

export {
  ensureContactStatsSynced,
  rebuildContactStats,
  rebuildContactStatsSliced,
  reconcileContactStatsDelta
} from './contact-stats-reconciler'

export {
  preferredAccountForContact,
  recordSentContacts,
  suggestContacts,
  type ContactSuggestion
} from './contact-suggest'
