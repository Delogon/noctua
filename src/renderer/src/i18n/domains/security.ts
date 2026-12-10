export const SECURITY_STRINGS = {
  // Phishing warning in the mail view
  // ── OpenPGP settings ──
  pgpHead: { en: 'Encryption (OpenPGP)', de: 'Verschlüsselung (OpenPGP)' },
  pgpIntro: {
    en: 'Noctua opens encrypted and signed email. Your key stays on this Mac.',
    de: 'Noctua öffnet verschlüsselte und signierte E-Mails. Dein Schlüssel bleibt auf diesem Mac.'
  },
  pgpKeyLine: { en: 'your key {fpr}', de: 'dein Schlüssel {fpr}' },
  pgpBackedUp: { en: 'backup saved', de: 'Sicherung gespeichert' },
  pgpNoBackup: { en: 'no backup yet', de: 'noch keine Sicherung' },
  pgpBackup: { en: 'Save backup', de: 'Sicherung speichern' },
  pgpExpiresOn: { en: 'valid until {date}', de: 'gültig bis {date}' },
  pgpExpired: { en: 'This key expired on {date}', de: 'Dieser Schlüssel ist am {date} abgelaufen' },
  pgpExpiredNote: {
    en: 'It still opens your older email, but others can no longer encrypt to it. Extending keeps the same key; export the public key again afterwards.',
    de: 'Ältere E-Mails öffnet er weiterhin, aber andere können nicht mehr an ihn verschlüsseln. Verlängern behält denselben Schlüssel; exportiere danach den öffentlichen Schlüssel erneut.'
  },
  pgpExtend: { en: 'Extend key (no expiry)', de: 'Schlüssel verlängern (ohne Ablauf)' },
  pgpExportPublic: { en: 'Export public key', de: 'Öffentlichen Schlüssel exportieren' },
  pgpDelete: { en: 'Remove', de: 'Entfernen' },
  pgpDeleteConfirm: {
    en: 'Really remove? Email encrypted to it can then no longer be opened',
    de: 'Wirklich entfernen? Damit verschlüsselte E-Mails lassen sich dann nicht mehr öffnen'
  },
  pgpRecoveryNote: {
    en: 'Write down this recovery code. You need it to restore the backup; Noctua does not keep it.',
    de: 'Schreib diesen Wiederherstellungscode auf. Du brauchst ihn, um die Sicherung einzuspielen; Noctua speichert ihn nicht.'
  },
  pgpRecoveryDone: { en: 'I wrote it down', de: 'Habe ich notiert' },
  pgpGenerate: { en: 'Create key', de: 'Schlüssel erzeugen' },
  pgpImportOwn: { en: 'Import my key', de: 'Meinen Schlüssel importieren' },
  pgpNoKey: {
    en: 'no key yet — needed to open email encrypted to you',
    de: 'noch kein Schlüssel – nötig, um an dich verschlüsselte E-Mails zu öffnen'
  },
  pgpPeerKeys: { en: 'Keys of contacts ({n})', de: 'Schlüssel von Kontakten ({n})' },
  pgpImportPeer: { en: 'Import a contact’s key', de: 'Schlüssel eines Kontakts importieren' },
  pgpSourceAutocrypt: { en: 'from their email', de: 'aus einer E-Mail' },
  pgpSourceManual: { en: 'imported', de: 'importiert' },
  pgpPasteLabel: { en: 'Key', de: 'Schlüssel' },
  pgpPastePlaceholder: {
    en: '-----BEGIN PGP … KEY BLOCK----- (paste, or pick a file below)',
    de: '-----BEGIN PGP … KEY BLOCK----- (einfügen oder unten eine Datei wählen)'
  },
  pgpFileLabel: { en: 'Key file', de: 'Schlüsseldatei' },
  pgpPassphrasePlaceholder: {
    en: 'Password of the key (if it has one)',
    de: 'Passwort des Schlüssels (falls vorhanden)'
  },
  pgpImportSubmit: { en: 'Import', de: 'Importieren' },
  pgpSourceWkd: { en: 'from their domain (WKD)', de: 'von ihrer Domain (WKD)' },
  pgpSourceKeyserver: { en: 'from keys.openpgp.org', de: 'von keys.openpgp.org' },
  pgpOn: { en: 'on', de: 'an' },
  pgpOff: { en: 'off', de: 'aus' },
  pgpEncryptHead: { en: 'Encrypt when possible', de: 'Verschlüsseln, wenn möglich' },
  pgpEncryptAuto: { en: 'automatically', de: 'automatisch' },
  pgpEncryptAsk: { en: 'only when I switch it on', de: 'nur wenn ich es einschalte' },
  pgpEncryptNote: {
    en: 'An email is encrypted when every recipient has a key. Otherwise it is sent as usual. You can switch it per email in the composer.',
    de: 'Eine E-Mail wird verschlüsselt, wenn alle Empfänger einen Schlüssel haben. Sonst geht sie wie gewohnt raus. Du kannst es pro E-Mail im Editor umschalten.'
  },
  pgpAutocryptHead: {
    en: 'Share my key automatically (Autocrypt)',
    de: 'Meinen Schlüssel automatisch mitsenden (Autocrypt)'
  },
  pgpAutocryptNote: {
    en: 'Creates a key for each account and attaches its public part to every email, so contacts can reply encrypted without any setup.',
    de: 'Erzeugt für jedes Konto einen Schlüssel und hängt den öffentlichen Teil an jede E-Mail, damit Kontakte ohne Einrichtung verschlüsselt antworten können.'
  },
  pgpLookupHead: { en: 'Look up recipient keys', de: 'Schlüssel von Empfängern suchen' },
  pgpLookupAll: { en: 'their domain + keys.openpgp.org', de: 'ihre Domain + keys.openpgp.org' },
  pgpLookupWkd: { en: 'their domain only', de: 'nur ihre Domain' },
  pgpLookupOff: { en: 'never', de: 'nie' },
  pgpLookupNote: {
    en: 'Asks the recipient’s domain (WKD) and then keys.openpgp.org for a key. The server learns which address you look up. Off while “Local only” is on.',
    de: 'Fragt die Domain des Empfängers (WKD) und danach keys.openpgp.org nach einem Schlüssel. Der Server erfährt, welche Adresse du suchst. Aus, solange „Nur lokal“ an ist.'
  },
  pgpComposeEncrypted: { en: 'Encrypted', de: 'Verschlüsselt' },
  pgpComposeEncryptedSmime: { en: 'Encrypted · S/MIME', de: 'Verschlüsselt · S/MIME' },
  pgpComposeEncryptedPq: { en: 'Encrypted · Quantum-safe', de: 'Verschlüsselt · Quantensicher' },
  pgpPqHead: {
    en: 'Quantum-safe encryption (RFC 9980)',
    de: 'Quantensichere Verschlüsselung (RFC 9980)'
  },
  pgpPqNote: {
    en: 'Keys get an extra ML-KEM-768 + X25519 part. Contacts whose app supports it encrypt quantum-safe; everyone else keeps using X25519. Signatures stay Ed25519.',
    de: 'Schlüssel bekommen einen zusätzlichen ML-KEM-768 + X25519-Teil. Kontakte, deren App das kann, verschlüsseln quantensicher; alle anderen nutzen weiter X25519. Signaturen bleiben Ed25519.'
  },
  smimeSignHead: { en: 'Sign with S/MIME', de: 'Mit S/MIME signieren' },
  smimeSignNote: {
    en: 'With an S/MIME certificate for the account, unencrypted email is signed. Outlook, Thunderbird and Apple’s email app show it as verified and can then encrypt replies to you.',
    de: 'Mit einem S/MIME-Zertifikat für das Konto werden unverschlüsselte E-Mails signiert. Outlook, Thunderbird und Apples E-Mail-App zeigen sie als geprüft und können dir danach verschlüsselt antworten.'
  },
  pgpPqBadge: { en: 'quantum-safe', de: 'quantensicher' },
  pgpPqAdd: { en: 'Add quantum-safe encryption', de: 'Quantensichere Verschlüsselung ergänzen' },
  pgpPqAddNote: {
    en: 'This key was imported. If you also use it in GnuPG, that copy cannot read email encrypted to the new part.',
    de: 'Dieser Schlüssel wurde importiert. Nutzt du ihn auch in GnuPG, kann diese Kopie E-Mails nicht lesen, die an den neuen Teil verschlüsselt sind.'
  },
  pgpComposeChecking: { en: 'Checking keys…', de: 'Schlüssel werden geprüft…' },
  pgpComposePlain: { en: 'Not encrypted', de: 'Nicht verschlüsselt' },
  pgpComposeBlocked: { en: 'Can’t encrypt', de: 'Verschlüsseln nicht möglich' },
  pgpComposeMissing: { en: 'no key for {addrs}', de: 'kein Schlüssel für {addrs}' },
  pgpComposeKeyChanged: {
    en: 'new key for {addrs}. If you did not expect that, confirm it with them by phone or in person.',
    de: 'neuer Schlüssel für {addrs}. Falls du das nicht erwartet hast, frag am Telefon oder persönlich nach.'
  },
  pgpComposeNoOwnKey: {
    en: 'this account has no key yet (Settings → Encryption)',
    de: 'dieses Konto hat noch keinen Schlüssel (Einstellungen → Verschlüsselung)'
  },
  pgpComposeEncrypt: { en: 'Encrypt', de: 'Verschlüsseln' },
  pgpComposeAddKey: { en: 'Add their key', de: 'Schlüssel hinzufügen' },
  pgpComposeAddKeys: { en: 'Add their keys', de: 'Schlüssel hinzufügen' },
  pgpComposeRequired: {
    en: 'your organization requires encryption',
    de: 'deine Organisation verlangt Verschlüsselung'
  },
  pgpManaged: { en: 'set by your organization', de: 'von deiner Organisation festgelegt' },
  pgpComposeSendPlain: { en: 'Send unencrypted', de: 'Unverschlüsselt senden' },
  pgpComposeAddKeyHead: {
    en: 'Public key for {addrs}: paste it or choose the file they sent you.',
    de: 'Öffentlicher Schlüssel für {addrs}: einfügen oder die Datei wählen, die du bekommen hast.'
  },
  pgpComposeKeyOther: {
    en: 'Saved, but this key belongs to {addrs}, not to the recipient.',
    de: 'Gespeichert, aber dieser Schlüssel gehört zu {addrs}, nicht zum Empfänger.'
  },
  pgpComposeSwitchOff: {
    en: 'End-to-end encrypted. Click to send this email unencrypted.',
    de: 'Ende-zu-Ende-verschlüsselt. Klicken, um diese E-Mail unverschlüsselt zu senden.'
  },
  pgpComposeSwitchOn: {
    en: 'Click to encrypt this email end-to-end.',
    de: 'Klicken, um diese E-Mail Ende-zu-Ende zu verschlüsseln.'
  },
  pgpAiHead: { en: 'AI and encrypted email', de: 'KI und verschlüsselte E-Mails' },
  pgpAiLocal: { en: 'local AI only', de: 'nur lokale KI' },
  pgpAiOff: { en: 'no AI', de: 'keine KI' },
  pgpAiAll: { en: 'like other email', de: 'wie andere E-Mails' },
  pgpAiNote: {
    en: 'external providers would see the decrypted text — “local AI only” keeps it on this Mac',
    de: 'externe Anbieter sähen den entschlüsselten Text – „nur lokale KI“ hält ihn auf diesem Mac'
  },
  // ── OpenPGP status in the mail view ──
  pgpEncrypted: { en: 'End-to-end encrypted', de: 'Ende-zu-Ende-verschlüsselt' },
  pgpEncryptedSigned: {
    en: 'End-to-end encrypted and signed by {addr}',
    de: 'Ende-zu-Ende-verschlüsselt und signiert von {addr}'
  },
  pgpSigned: { en: 'Signed by {addr}', de: 'Signiert von {addr}' },
  pgpUnknownKey: {
    en: 'Signed with a key Noctua does not know yet',
    de: 'Signiert mit einem Schlüssel, den Noctua noch nicht kennt'
  },
  pgpUnsignedNote: {
    en: 'not signed — the sender is not confirmed by a signature',
    de: 'nicht signiert – der Absender ist nicht per Signatur bestätigt'
  },
  pgpUnknownKeyNote: {
    en: 'the sender is not confirmed until their key is known',
    de: 'der Absender ist erst bestätigt, wenn sein Schlüssel bekannt ist'
  },
  pgpKeyNote: { en: 'key {fpr}', de: 'Schlüssel {fpr}' },
  smimeCertsHead: { en: 'S/MIME certificates', de: 'S/MIME-Zertifikate' },
  smimeImport: { en: 'Import .p12', de: '.p12 importieren' },
  smimeNone: {
    en: 'none yet: S/MIME certificates come from your company or a CA',
    de: 'noch keine: S/MIME-Zertifikate bekommst du von deiner Firma oder einer CA'
  },
  smimeIssuer: { en: 'issued by {issuer}', de: 'ausgestellt von {issuer}' },
  smimeValidUntil: { en: 'valid until {date}', de: 'gültig bis {date}' },
  smimeRemove: { en: 'Remove', de: 'Entfernen' },
  smimeFileLabel: { en: 'Certificate file (.p12, .pfx)', de: 'Zertifikatsdatei (.p12, .pfx)' },
  smimePasswordPlaceholder: { en: 'File password', de: 'Passwort der Datei' },
  smimeImportNote: {
    en: 'Noctua then opens S/MIME email encrypted to this certificate. The private key stays on this Mac, sealed with a key from your keychain.',
    de: 'Noctua öffnet dann S/MIME-E-Mails, die an dieses Zertifikat verschlüsselt sind. Der private Schlüssel bleibt auf diesem Mac, versiegelt mit einem Schlüssel aus deinem Schlüsselbund.'
  },
  smimeCertNote: { en: 'S/MIME certificate {fpr}', de: 'S/MIME-Zertifikat {fpr}' },
  smimeUntrusted: {
    en: 'Signed with an S/MIME certificate from an issuer Noctua does not know',
    de: 'Signiert mit einem S/MIME-Zertifikat eines Ausstellers, den Noctua nicht kennt'
  },
  smimeUntrustedNote: {
    en: 'the signature is intact, but the sender is not confirmed',
    de: 'die Signatur ist unverändert, aber der Absender ist nicht bestätigt'
  },
  smimeEncrypted: {
    en: 'This email is encrypted with S/MIME, and the matching certificate is missing on this Mac',
    de: 'Diese E-Mail ist mit S/MIME verschlüsselt, und auf diesem Mac fehlt das passende Zertifikat'
  },
  smimeEncryptedNote: {
    en: 'Import your certificate (.p12) under Settings → Encryption; the email then opens automatically',
    de: 'Importiere dein Zertifikat (.p12) unter Einstellungen → Verschlüsselung, dann öffnet sich die E-Mail von selbst'
  },
  pgpInvalid: {
    en: 'Invalid signature: this email was changed after signing, or the signature is broken',
    de: 'Ungültige Signatur: Diese E-Mail wurde nach dem Signieren verändert oder die Signatur ist beschädigt'
  },
  pgpMismatch: {
    en: 'Signed by {addr} — not by the sender shown above',
    de: 'Signiert von {addr} – nicht vom oben angezeigten Absender'
  },
  pgpFailed: {
    en: 'This email is encrypted, but the matching key is missing on this Mac',
    de: 'Diese E-Mail ist verschlüsselt, aber auf diesem Mac fehlt der passende Schlüssel'
  },
  pgpFailedNote: {
    en: 'Import your key under Settings → Encryption; the email then opens automatically',
    de: 'Importiere deinen Schlüssel unter Einstellungen → Verschlüsselung, dann öffnet sich die E-Mail von selbst'
  },
  phishingBanner: {
    en: 'This email looks like phishing — do not click links or enter credentials.',
    de: 'Diese E-Mail sieht nach Phishing aus – klicke keine Links, gib keine Zugangsdaten ein.'
  },
  phishingSuspiciousBanner: {
    en: 'Some warning signs — check the sender and links before you click.',
    de: 'Einige Warnzeichen – prüfe Absender und Links, bevor du klickst.'
  },
  spamBanner: { en: 'This email looks like spam.', de: 'Diese E-Mail sieht nach Spam aus.' },
  spamSuspiciousBanner: {
    en: 'This email may be unwanted bulk advertising.',
    de: 'Diese E-Mail könnte unerwünschte Massenwerbung sein.'
  },
  phishingSignals: { en: 'Warning signs', de: 'Warnzeichen' },
  phishingNote: {
    en: 'Local assessment by rules and your decision model — it can be wrong.',
    de: 'Lokale Einschätzung aus Regeln und deinem Entscheidungsmodell – kann irren.'
  },
  securityRulesNote: {
    en: 'Local check by rules, no AI involved — it can be wrong.',
    de: 'Lokale Prüfung durch Regeln, ohne KI – kann irren.'
  },
  securityMoveToJunk: { en: 'Move to junk', de: 'In den Spam-Ordner' },
  securityHead: { en: 'Spam & phishing', de: 'Spam & Phishing' },
  securityAutoJunkToggle: {
    en: 'Move likely spam to junk automatically',
    de: 'Wahrscheinlichen Spam automatisch aussortieren'
  },
  securityAutoJunkNote: {
    en: 'only when the decision model confirms it; never for known contacts',
    de: 'nur mit Bestätigung durch das Entscheidungsmodell; nie bei bekannten Kontakten'
  },
  threatReasonHomoglyphSender: {
    en: 'The sender domain uses look-alike letters from another alphabet (e.g. Cyrillic)',
    de: 'Die Absenderdomain nutzt Ersatzzeichen aus einem anderen Alphabet (z. B. kyrillisch)'
  },
  threatReasonLookalikeSender: {
    en: 'The sender domain imitates a well-known brand with swapped characters',
    de: 'Die Absenderdomain imitiert eine bekannte Marke mit vertauschten Zeichen'
  },
  threatReasonBrandFreemail: {
    en: 'The name claims to be a company, but it was sent from a free email address',
    de: 'Der Name gibt sich als Firma aus, die E-Mail kommt aber von einer Freemail-Adresse'
  },
  threatReasonBrandOtherDomain: {
    en: 'The name claims to be a well-known company, but the email comes from a domain that is not theirs',
    de: 'Der Name gibt sich als bekannte Firma aus, die E-Mail kommt aber von einer fremden Domain'
  },
  threatReasonExecutiveFreemail: {
    en: 'The name carries an executive title (e.g. CEO), but it was sent from a free email address',
    de: 'Der Name trägt einen Chef-Titel (z. B. Geschäftsführer), die E-Mail kommt aber von einer Freemail-Adresse'
  },
  threatReasonSensitiveRequest: {
    en: 'Asks for bank details, card data, a password or a fee',
    de: 'Fragt nach Bankdaten, Kartendaten, einem Passwort oder einer Gebühr'
  },
  threatReasonConfidentialPayment: {
    en: 'Asks for a payment or transfer to be kept confidential (typical of CEO fraud)',
    de: 'Verlangt eine vertrauliche Zahlung oder Überweisung (typisch für Chef-Betrug)'
  },
  threatReasonDmarcFail: {
    en: 'DMARC check failed — the sender domain did not authorize this email',
    de: 'DMARC-Prüfung fehlgeschlagen – die Absenderdomain hat die E-Mail nicht autorisiert'
  },
  threatReasonAuthFail: {
    en: 'SPF or DKIM check of the sender failed',
    de: 'SPF- oder DKIM-Prüfung des Absenders fehlgeschlagen'
  },
  threatReasonServerSpam: {
    en: 'Your mail server marked this email as spam',
    de: 'Dein Mailserver hat die E-Mail als Spam markiert'
  },
  threatReasonMixedScript: {
    en: 'Words mix Latin with Cyrillic/Greek look-alike letters ({n})',
    de: 'Wörter mischen lateinische mit kyrillischen/griechischen Ersatzzeichen ({n})'
  },
  threatReasonInvisible: {
    en: 'Invisible characters hidden between letters',
    de: 'Unsichtbare Zeichen zwischen den Buchstaben versteckt'
  },
  threatReasonBidi: {
    en: 'Text-direction control characters disguise the subject, name or a file name',
    de: 'Steuerzeichen für die Schreibrichtung tarnen Betreff, Name oder Dateinamen'
  },
  threatReasonHomoglyphLink: {
    en: 'Links lead to a domain with look-alike letters ({n})',
    de: 'Links führen auf eine Domain mit Ersatzzeichen ({n})'
  },
  threatReasonLookalikeLink: {
    en: 'Links lead to a domain imitating a well-known brand ({n})',
    de: 'Links führen auf eine Domain, die eine bekannte Marke imitiert ({n})'
  },
  threatReasonUserinfoLink: {
    en: 'Links hide the real target behind an “@” ({n})',
    de: 'Links verstecken das echte Ziel hinter einem „@“ ({n})'
  },
  threatReasonScriptLink: {
    en: 'Links contain script or data URLs ({n})',
    de: 'Links enthalten Skript- oder Daten-URLs ({n})'
  },
  threatReasonShortener: {
    en: 'Links use a URL shortener that hides the target ({n})',
    de: 'Links nutzen einen URL-Kürzer, der das Ziel verbirgt ({n})'
  },
  threatReasonForm: {
    en: 'The email contains an input form',
    de: 'Die E-Mail enthält ein Eingabeformular'
  },
  threatReasonUrgency: {
    en: 'Pressure phrases (account locked, confirm your data) together with links',
    de: 'Druck-Formulierungen (Konto gesperrt, Daten bestätigen) zusammen mit Links'
  },
  threatReasonDangerousAttachment: {
    en: 'Executable attachment — program, script or disk image ({n})',
    de: 'Ausführbarer Anhang – Programm, Skript oder Disk-Image ({n})'
  },
  threatReasonMacroAttachment: {
    en: 'Attachment with Office macros ({n})',
    de: 'Anhang mit Office-Makros ({n})'
  },
  threatReasonHtmlAttachment: {
    en: 'HTML/SVG attachment — a common way to deliver fake login pages ({n})',
    de: 'HTML-/SVG-Anhang – beliebter Weg für gefälschte Login-Seiten ({n})'
  },
  threatReasonDoubleExtension: {
    en: 'Attachment disguised with a double extension, e.g. “invoice.pdf.exe” ({n})',
    de: 'Anhang mit doppelter Dateiendung getarnt, z. B. „rechnung.pdf.exe“ ({n})'
  },
  threatReasonSpamPhrases: {
    en: 'Typical spam phrases — prizes, crypto returns, inheritance ({n})',
    de: 'Typische Spam-Formulierungen – Gewinne, Krypto-Rendite, Erbschaft ({n})'
  },
  threatReasonShouting: {
    en: 'Subject in capitals or with piled-up !!!/$$$',
    de: 'Betreff in Großbuchstaben oder mit gehäuften !!!/$$$'
  },
  threatReasonImageOnly: {
    en: 'The email consists almost entirely of images',
    de: 'Die E-Mail besteht fast nur aus Bildern'
  },
  threatReasonHiddenText: {
    en: 'Lots of hidden text in the HTML',
    de: 'Viel versteckter Text im HTML'
  },
  phishReasonDisplayName: {
    en: 'The display name shows a different domain than the real sender address',
    de: 'Der Anzeigename nennt eine andere Domain als die echte Absenderadresse'
  },
  phishReasonReplyTo: {
    en: 'Replies would go to a different domain than the sender',
    de: 'Antworten würden an eine andere Domain gehen als die des Absenders'
  },
  phishReasonLinkMismatch: {
    en: 'Links show one address but lead to another ({n})',
    de: 'Links zeigen eine Adresse an, führen aber woandershin ({n})'
  },
  phishReasonIpLink: {
    en: 'Links point to a bare IP address ({n})',
    de: 'Links führen auf eine rohe IP-Adresse ({n})'
  },
  phishReasonPunycode: {
    en: 'Links use a look-alike (punycode) domain ({n})',
    de: 'Links nutzen eine Domain mit Ersatzzeichen (Punycode) ({n})'
  }
} as const
