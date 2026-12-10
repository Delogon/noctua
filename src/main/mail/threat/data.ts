/** Static wordlists, regex catalogs, Unicode entity decoders, and canonical signal definitions. */

export const MAX_TEXT_SCAN = 20_000
export const MAX_HTML_SCAN = 400_000
export const MAX_LINK_TEXT_SCAN = 2_000

/** Canonical signal registry: counted signals emit "name:count", others emit "name". */
export const SIGNAL_DEFS = {
  // Counted signals
  link_mismatch: { counted: true },
  ip_link: { counted: true },
  punycode_link: { counted: true },
  homoglyph_link: { counted: true },
  lookalike_link: { counted: true },
  userinfo_link: { counted: true },
  script_link: { counted: true },
  shortener_link: { counted: true },
  mixed_script: { counted: true },
  dangerous_attachment: { counted: true },
  macro_attachment: { counted: true },
  html_attachment: { counted: true },
  double_extension: { counted: true },
  spam_phrases: { counted: true },
  // Single signals
  display_name_domain: { counted: false },
  reply_to_differs: { counted: false },
  homoglyph_sender: { counted: false },
  lookalike_sender: { counted: false },
  brand_freemail: { counted: false },
  brand_other_domain: { counted: false },
  executive_freemail: { counted: false },
  dmarc_fail: { counted: false },
  auth_fail: { counted: false },
  server_spam: { counted: false },
  invisible_chars: { counted: false },
  bidi_control: { counted: false },
  credential_form: { counted: false },
  urgency_language: { counted: false },
  sensitive_request: { counted: false },
  confidential_payment: { counted: false },
  shouting_subject: { counted: false },
  image_only: { counted: false },
  hidden_text: { counted: false }
} as const satisfies Record<string, { readonly counted: boolean }>

export type ThreatSignalName = keyof typeof SIGNAL_DEFS

export const THREAT_SIGNAL_NAMES = Object.keys(SIGNAL_DEFS) as ThreatSignalName[]

const COUNTED_SIGNALS = new Set<string>(
  Object.entries(SIGNAL_DEFS)
    .filter(([, def]) => def.counted)
    .map(([name]) => name)
)

export function isCountedSignal(name: string): boolean {
  return COUNTED_SIGNALS.has(name)
}

/** Brands that are often spoofed → their real (base) domains. */
export const BRANDS: Record<string, string[]> = {
  paypal: ['paypal.com', 'paypal.de', 'paypal.me'],
  apple: ['apple.com', 'icloud.com', 'me.com'],
  icloud: ['icloud.com', 'apple.com'],
  microsoft: ['microsoft.com', 'outlook.com', 'live.com', 'office.com', 'hotmail.com'],
  outlook: ['outlook.com', 'microsoft.com', 'live.com', 'office.com'],
  office365: ['office.com', 'microsoft.com', 'office365.com'],
  google: ['google.com', 'gmail.com', 'google.de', 'youtube.com'],
  gmail: ['gmail.com', 'google.com'],
  amazon: ['amazon.com', 'amazon.de', 'amazon.co.uk', 'amazon.fr', 'amazon.it', 'amazon.es'],
  netflix: ['netflix.com'],
  facebook: ['facebook.com', 'facebookmail.com', 'meta.com'],
  instagram: ['instagram.com', 'facebookmail.com', 'meta.com'],
  whatsapp: ['whatsapp.com', 'meta.com'],
  linkedin: ['linkedin.com'],
  dhl: ['dhl.com', 'dhl.de'],
  fedex: ['fedex.com'],
  docusign: ['docusign.com', 'docusign.net'],
  dropbox: ['dropbox.com', 'dropboxmail.com'],
  ebay: ['ebay.com', 'ebay.de'],
  sparkasse: ['sparkasse.de'],
  postbank: ['postbank.de'],
  commerzbank: ['commerzbank.de', 'commerzbank.com'],
  coinbase: ['coinbase.com'],
  binance: ['binance.com'],
  adobe: ['adobe.com'],
  telekom: ['telekom.de', 't-online.de'],
  vodafone: ['vodafone.de', 'vodafone.com'],
  // Banks and payment (DE/AT/CH and international)
  volksbank: ['volksbank.de', 'vr.de'],
  raiffeisen: ['raiffeisen.de', 'raiffeisen.at', 'raiffeisen.ch'],
  comdirect: ['comdirect.de'],
  consorsbank: ['consorsbank.de'],
  dkb: ['dkb.de'],
  targobank: ['targobank.de'],
  hypovereinsbank: ['hypovereinsbank.de', 'unicredit.de'],
  santander: ['santander.de', 'santander.com'],
  postfinance: ['postfinance.ch'],
  revolut: ['revolut.com'],
  klarna: ['klarna.com', 'klarna.de'],
  visa: ['visa.com', 'visa.de'],
  mastercard: ['mastercard.com', 'mastercard.de'],
  americanexpress: ['americanexpress.com', 'aexp.com'],
  // Parcel carriers
  dpd: ['dpd.de', 'dpd.com'],
  hermes: ['myhermes.de', 'hermesworld.com', 'hermes-europe.eu'],
  gls: ['gls-group.eu', 'gls-group.com', 'gls-pakete.de'],
  ups: ['ups.com'],
  usps: ['usps.com'],
  // Tax and government
  elster: ['elster.de'],
  irs: ['irs.gov'],
  // Services commonly imitated
  spotify: ['spotify.com'],
  zoom: ['zoom.us', 'zoom.com'],
  wetransfer: ['wetransfer.com'],
  airbnb: ['airbnb.com', 'airbnb.de'],
  zalando: ['zalando.de', 'zalando.com'],
  ionos: ['ionos.de', 'ionos.com'],
  strato: ['strato.de']
}

/** Freemail providers: a bank/service never writes from here. */
export const FREEMAIL = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'yahoo.com',
  'yahoo.de',
  'icloud.com',
  'me.com',
  'aol.com',
  'gmx.de',
  'gmx.net',
  'gmx.at',
  'web.de',
  't-online.de',
  'mail.ru',
  'yandex.ru',
  'proton.me',
  'protonmail.com',
  'gmx.ch',
  'gmx.com',
  'mail.com',
  'outlook.de',
  'hotmail.de',
  'live.de',
  'msn.com',
  'yahoo.co.uk',
  'yahoo.fr',
  'freenet.de',
  'arcor.de',
  'posteo.de',
  'posteo.net',
  'mailbox.org',
  'tutanota.com',
  'tuta.io',
  'zoho.com',
  'yandex.com',
  'qq.com',
  '163.com'
])

export const SHORTENERS = new Set([
  'bit.ly',
  'tinyurl.com',
  'goo.gl',
  'ow.ly',
  'is.gd',
  'buff.ly',
  'cutt.ly',
  'rebrand.ly',
  'shorturl.at',
  'rb.gy',
  'tiny.cc',
  't.ly',
  'v.gd',
  's.id',
  'shorte.st',
  'adf.ly',
  'qrco.de',
  'bit.do',
  'tr.im',
  'clck.ru',
  'urlz.fr',
  'cutt.us'
])

// Deliberately bilingual: the patterns recognize German AND English mail content
export const URGENCY_PHRASES = [
  /verify your (?:account|identity|email)/i,
  /confirm your (?:account|identity|details|payment)/i,
  /account (?:has been |will be |is )?(?:suspended|locked|limited|disabled|closed)/i,
  /unusual (?:sign[- ]?in )?activity/i,
  /password (?:will )?expire/i,
  /update your (?:payment|billing)/i,
  /within 24 hours/i,
  /bestätigen sie (?:ihr(?:e|en)?|jetzt) (?:konto|identität|daten|zahlung)/i,
  /(?:konto|zugang|karte) (?:wurde |wird )?(?:gesperrt|eingeschränkt|deaktiviert)/i,
  /(?:ungewöhnliche|verdächtige) (?:anmelde)?aktivität/i,
  /passwort läuft (?:bald )?ab/i,
  /(?:zahlungs|konto)(?:informationen|daten) (?:aktualisieren|bestätigen|verifizieren)/i,
  /innerhalb von (?:24|48) stunden/i,
  /letzte mahnung/i
]

export const SPAM_PHRASES = [
  /\b(?:viagra|cialis|levitra)\b/i,
  /\bcasino\b/i,
  /\b(?:lottery|lotto)\b/i,
  /\byou(?:'ve| have)? won\b/i,
  /\bsie haben (?:\w+ )?gewonnen\b/i,
  /\bjackpot\b/i,
  /\b(?:bitcoin|crypto(?:currency)?|krypto)\b.{0,40}\b(?:profit|investment|invest|rendite|gewinn)/i,
  /\bmake money (?:fast|online|from home)\b/i,
  /\b100\s?% (?:free|kostenlos|gratis)\b/i,
  /\brisk[- ]free\b/i,
  /\bno credit check\b/i,
  /\b(?:hot )?singles in (?:your|ihrer) (?:area|nähe)\b/i,
  /\b(?:inheritance|erbschaft|beneficiary|begünstigter)\b/i,
  /\b\d+(?:[.,]\d+)? million (?:dollars|usd|euro)\b|\bmillionen (?:euro|dollar)\b/i,
  /\b(?:dear friend|lieber freund)\b/i,
  /\b(?:act now|jetzt handeln)\b/i,
  /\blimited[- ]time offer\b/i,
  /\b(?:weight loss|abnehmen ohne)\b/i,
  /\bwire transfer\b|\bwestern union\b|\bmoneygram\b/i
]

/**
 * Requests for credentials, payment data or a small fee. Only phrased as a
 * request ("send us your bank details"): invoices mention "Bankverbindung" or
 * IBANs all the time.
 */
export const SENSITIVE_REQUEST_PHRASES = [
  /(?<!\p{L})(?:senden|schicken|übermitteln|bestätigen|nennen|geben) sie (?:uns )?(?:bitte )?(?:hier )?ihre (?:bankdaten|kontodaten|bankverbindung|kreditkarten(?:daten|nummer)|kartendaten|zugangsdaten|anmeldedaten|kennwort|passwort|pin|tan)(?!\p{L})/iu,
  /(?<!\p{L})(?:zahlen|begleichen|überweisen) sie (?:die|eine|den) (?:\p{L}+ )?(?:zollgebühr|nachgebühr|bearbeitungsgebühr|zustellgebühr|gebühr)(?!\p{L})/iu,
  /(?<!\p{L})(?:send|provide|confirm|enter|update|verify) (?:us )?(?:with )?your (?:bank (?:details|account(?: details)?)|(?:credit )?card (?:number|details)|login (?:details|credentials)|password|pin)(?!\p{L})/iu,
  /(?<!\p{L})pay (?:the|a) (?:small )?(?:customs|delivery|shipping|redelivery|release|handling) fee(?!\p{L})/iu
]

/** Executive titles that CEO fraud puts into the display name. */
export const EXECUTIVE_TITLE =
  /(?<!\p{L})(?:ceo|cfo|coo|geschäftsführer(?:in)?|vorstand|vorstandsvorsitzende[rn]?|managing director|president|präsident(?:in)?)(?!\p{L})/iu

/** CEO fraud: a confidential payment or transfer. */
const PAYMENT_WORD = String.raw`(?:überweisung|wire transfer|bank transfer|zahlung|payment)`
const SECRECY_WORD = String.raw`(?:vertraulich|confidential|diskret|discreet)`
export const CONFIDENTIAL_PAYMENT = new RegExp(
  String.raw`(?<!\p{L})(?:${PAYMENT_WORD}[\s\S]{0,120}${SECRECY_WORD}|${SECRECY_WORD}[\s\S]{0,120}${PAYMENT_WORD})(?!\p{L})`,
  'iu'
)

export const BIDI_CONTROL_RE = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g

/** Find invisible characters even when they appear as HTML entities in the source. */
export function decodeInvisibleEntities(html: string): string {
  return html
    .replace(/&#8203;|&#x200b;/gi, '\u200b')
    .replace(/&zwnj;|&#8204;|&#x200c;/gi, '\u200c')
    .replace(/&zwj;|&#8205;|&#x200d;/gi, '\u200d')
    .replace(/&#8288;|&#x2060;/gi, '\u2060')
    .replace(/&#65279;|&#xfeff;/gi, '\ufeff')
    .replace(/<[^>]*>/g, '')
}

export const DANGEROUS_EXT =
  /\.(?:exe|scr|com|pif|bat|cmd|vbs|vbe|js|jse|wsf|wsh|hta|msi|msp|jar|lnk|ps1|reg|cpl|iso|img|vhdx?|apk|xll|appx|msix)$/i
export const MACRO_EXT = /\.(?:docm|dotm|xlsm|xltm|xlam|pptm|potm|ppam)$/i
export const HTML_EXT = /\.(?:html?|shtml|xhtml|svg|mht)$/i
export const DOUBLE_EXT =
  /\.(?:pdf|docx?|xlsx?|pptx?|jpe?g|png|gif|txt|rtf|zip|csv)\s*\.(?:[a-z0-9]{2,5})$/i
