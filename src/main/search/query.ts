import { foldSharpS } from './fold'

const STOP_WORDS = new Set([
  // Natural German questions
  'aber',
  'als',
  'auch',
  'auf',
  'aus',
  'bei',
  'bin',
  'bis',
  'das',
  'dass',
  'der',
  'die',
  'dieser',
  'diese',
  'dieses',
  'eine',
  'einer',
  'einem',
  'einen',
  'email',
  'mail',
  'für',
  'hat',
  'habe',
  'haben',
  'ich',
  'im',
  'in',
  'ist',
  'mir',
  'mit',
  'meine',
  'meiner',
  'mich',
  'nach',
  'oder',
  'sie',
  'sind',
  'und',
  'von',
  'wann',
  'war',
  'was',
  'wegen',
  'welche',
  'welcher',
  'welchem',
  'welchen',
  'wer',
  'wie',
  'wo',
  'wurde',
  'wurden',
  'zum',
  'zur',
  // English questions in a mixed mailbox
  'a',
  'an',
  'and',
  'are',
  'did',
  'do',
  'email',
  'for',
  'from',
  'how',
  'i',
  'in',
  'is',
  'mail',
  'me',
  'my',
  'of',
  'on',
  'the',
  'to',
  'was',
  'what',
  'when',
  'where',
  'which',
  'who',
  'with'
])

function rawQueryTokens(query: string): string[] {
  return (query.toLocaleLowerCase('de-DE').match(/[\p{L}\p{N}]+/gu) ?? []).filter(
    (token) => token.length >= 2
  )
}

/** Meaningful terms for the local FTS path. */
export function queryTerms(query: string): string[] {
  const raw = rawQueryTokens(query)
  const meaningful = raw.filter((token) => !STOP_WORDS.has(token))
  return [...new Set(meaningful.length > 0 ? meaningful : raw)].slice(0, 16)
}

export function ftsTerms(query: string): string[] {
  return queryTerms(query)
    .map((term) => foldSharpS(term))
    .filter((term) => term.length >= 3)
}

/**
 * Only self-built, quoted terms reach MATCH. With the trigram index a quoted
 * term matches any substring — this is what makes German compounds findable
 * ("tafeln" → "großflächentafeln"). Terms below three characters cannot hit
 * the trigram index and are dropped; ß is folded to ss like at index time.
 */
export function buildFtsMatch(query: string): string {
  return ftsTerms(query)
    .map((term) => `"${term.replace(/"/g, '""')}"`)
    .join(' OR ')
}
