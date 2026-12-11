export * from './client'
export {
  XML_HEAD,
  PROPFIND_ETAG,
  systemDns,
  looksLikeEmail,
  looksLikeBareDomain,
  collectionUrl,
  sameCollection,
  cleanEtag,
  propEtag,
  supportsSyncCollectionReport,
  buildDiscoveryCandidates,
  probeDiscoveryStart,
  runDiscoveryLoop,
  extractEtagEntries,
  multigetResources,
  type SrvRecord,
  type DnsResolver,
  type EtagEntry,
  type DiscoveryStart
} from './discovery'
export * from './sync-collection'
export {
  candidateUrlsForDomain,
  knownCalDavProvider,
  normalizeCalendarColor,
  discoverCalDav,
  listCalendars,
  getCalendarState,
  queryEtags,
  multiget,
  fetchEtag,
  type DavCalendarInfo,
  type DiscoveryResult,
  type DiscoverOptions,
  type FetchedObject
} from './caldav'
export * from './multistatus'
export * from './url'
export { parseXml, XmlParseError, NS, type XmlNode } from './xml'
export * from './carddav'
