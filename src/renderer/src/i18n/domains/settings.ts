export const SETTINGS_STRINGS = {
  // ── Settings ──
  settingsHead: { en: 'Settings — local, yours', de: 'Einstellungen – lokal, ganz deine' },
  setAccounts: { en: 'Accounts', de: 'Konten' },
  setStyle: { en: 'Style', de: 'Stil' },
  setIntel: { en: 'AI', de: 'KI' },
  setAccountsSub: {
    en: '{n} connected · Google, Microsoft, IMAP',
    de: '{n} verbunden · Google, Microsoft, IMAP'
  },
  setStyleSub: { en: 'one per address', de: 'einer pro Adresse' },
  setIntelSubNoKey: { en: 'bring your own OpenRouter key', de: 'eigener OpenRouter-Schlüssel' },
  setIntelSub: { en: '{scan} scans · {write} writes', de: '{scan} scannt · {write} schreibt' },
  setCalendars: { en: 'Calendars & contacts', de: 'Kalender & Kontakte' },
  setCalendarsSub: { en: 'CalDAV, CardDAV, task sync', de: 'CalDAV, CardDAV, Aufgaben-Sync' },
  calendarsSheetSub: {
    en: 'Calendars, address books and task lists from your servers',
    de: 'Kalender, Adressbücher und Aufgabenlisten von deinen Servern'
  },
  setPrivacy: { en: 'Privacy & security', de: 'Datenschutz & Sicherheit' },
  setPrivacySub: {
    en: 'remote images, spam, app lock, updates',
    de: 'externe Bilder, Spam, App-Sperre, Updates'
  },
  privacySheetSub: {
    en: 'What an email may load, spam and phishing, locking Noctua, and updates',
    de: 'Was E-Mails nachladen dürfen, Spam und Phishing, die App-Sperre und Updates'
  },
  setEncryption: { en: 'Encryption', de: 'Verschlüsselung' },
  setEncryptionSub: { en: 'OpenPGP and S/MIME keys', de: 'OpenPGP- und S/MIME-Schlüssel' },
  encryptionSheetSub: {
    en: 'Your keys, your contacts’ keys and when email is encrypted',
    de: 'Deine Schlüssel, die deiner Kontakte und wann E-Mails verschlüsselt werden'
  },
  setTech: { en: 'Under the hood', de: 'Unter der Haube' },
  setTechSub: { en: 'how the owl thinks — in pictures', de: 'wie die Eule denkt – in Bildern' },
  connectedAddresses: { en: 'Connected addresses', de: 'Verbundene Adressen' },
  accountName: { en: 'Account name', de: 'Kontoname' },
  accountNamePh: {
    en: 'Account name, e.g. Personal or Europe',
    de: 'Kontoname, z. B. Privat oder Europa'
  },
  accountNameEditHint: {
    en: 'Edit account name · saves automatically',
    de: 'Kontoname bearbeiten · wird automatisch gespeichert'
  },
  accountNameSaving: { en: 'saving…', de: 'speichert…' },
  accountNameSaved: { en: '✓ saved', de: '✓ gespeichert' },
  toastAccountNameRequired: {
    en: 'Please enter a unique account name',
    de: 'Bitte gib einen eindeutigen Kontonamen ein'
  },
  microsoftBrowserNote: {
    en: 'the Microsoft login opens in your browser',
    de: 'die Microsoft-Anmeldung öffnet sich im Browser'
  },
  googleBrowserNote: {
    en: 'the Google login opens in your browser — no app password needed',
    de: 'die Google-Anmeldung öffnet sich im Browser – kein App-Passwort nötig'
  },
  accountsSub: {
    en: 'One style per address · Indexed locally',
    de: 'Ein Stil pro Adresse · Lokal indexiert'
  },
  synced: { en: '✓ synced', de: '✓ synchronisiert' },
  indexing: { en: 'indexing…', de: 'indexiert…' },
  errorState: { en: 'error', de: 'Fehler' },
  disconnect: { en: 'Disconnect', de: 'Trennen' },
  // Second-click confirmation when disconnecting (Design 3b)
  disconnectHint: {
    en: 'removes the account + its local index',
    de: 'entfernt das Konto und seinen lokalen Index'
  },
  disconnectYes: { en: 'Yes, disconnect', de: 'Ja, trennen' },
  disconnectKeep: { en: 'Keep', de: 'Behalten' },
  // Inline sync error (Design 3b): stored error text + timestamp
  syncFailed: { en: 'sync failed', de: 'Sync fehlgeschlagen' },
  syncNeedsReauth: { en: 'sign-in needed', de: 'Anmeldung nötig' },
  syncNeedsReauthHint: {
    en: 'The server rejected the sign-in — update the password or sign in again.',
    de: 'Der Server hat die Anmeldung abgelehnt – aktualisiere das Passwort oder melde dich erneut an.'
  },
  credReenter: { en: 'Re-enter password', de: 'Passwort neu eingeben' },
  credSignInAgain: { en: 'Sign in again', de: 'Erneut anmelden' },
  credNewPassword: { en: 'New password', de: 'Neues Passwort' },
  credSave: { en: 'Save', de: 'Speichern' },
  credChecking: { en: 'checking···', de: 'wird geprüft···' },
  credCancel: { en: 'Cancel', de: 'Abbrechen' },
  toastCredUpdated: { en: 'Password updated', de: 'Passwort aktualisiert' },
  toastReauthorized: { en: 'Signed in again', de: 'Erneut angemeldet' },
  sinceTime: { en: 'since {time}', de: 'seit {time}' },
  addAddress: { en: 'Add an address', de: 'Adresse hinzufügen' },
  waitingForBrowser: {
    en: 'waiting for the browser sign-in···',
    de: 'wartet auf die Anmeldung im Browser···'
  },
  waitingForBrowserHint: { en: '— check your browser window', de: '– sieh im Browserfenster nach' },
  cancelCaps: { en: 'Cancel', de: 'Abbrechen' },
  imapAddrPh: { en: 'address — you@yourdomain.com', de: 'Adresse – du@deinedomain.de' },
  imapHostPh: { en: 'imap host — mail.yourdomain.com', de: 'IMAP-Host – mail.deinedomain.de' },
  smtpHostOptionalPh: { en: 'smtp host — empty = same as imap', de: 'SMTP-Host – leer = wie IMAP' },
  imapPassPh: { en: 'password', de: 'Passwort' },
  connect: { en: 'Connect', de: 'Verbinden' },
  imapNote: {
    en: 'port 993 = SSL, others STARTTLS · Proton Bridge: 127.0.0.1, ports 1143/1025',
    de: 'Port 993 = SSL, sonst STARTTLS · Proton Bridge: 127.0.0.1, Ports 1143/1025'
  },
  accountsFootnote: {
    en: 'New addresses appear in the filters after the first sync. The owl reads that account’s Sent folder and starts learning its style.',
    de: 'Neue Adressen tauchen nach dem ersten Sync in den Filtern auf. Die Eule liest den Ordner „Gesendet“ dieses Kontos und beginnt, seinen Stil zu lernen.'
  },
  mailCount: { en: '{n} emails', de: '{n} E-Mails' },
  customModelToggle: { en: 'custom model…', de: 'eigenes Modell…' },
  customModelNote: {
    en: 'The listed models are tried and tested. Any OpenRouter model works too — cost and suitability are then up to you. The test runs a sample email through the scanner prompt.',
    de: 'Die aufgeführten Modelle sind erprobt. Jedes OpenRouter-Modell funktioniert ebenfalls – Kosten und Eignung musst du dann selbst einschätzen. Der Test schickt eine Beispiel-E-Mail durch den Scanner-Prompt.'
  },
  customModelPh: {
    en: 'provider/model — e.g. moonshotai/kimi-k2',
    de: 'anbieter/modell – z. B. moonshotai/kimi-k2'
  },
  customModelTest: { en: 'Test', de: 'Testen' },
  customModelApply: { en: 'Use model', de: 'Übernehmen' },
  customModelOk: { en: '✓ works — {ms} ms · ~{cost}', de: '✓ funktioniert – {ms} ms · ca. {cost}' },
  customModelFailed: { en: 'test failed', de: 'Test fehlgeschlagen' },
  customModelOkShort: { en: '✓ works', de: '✓ funktioniert' },
  customModelHint: { en: 'What to do', de: 'Abhilfe' },
  customModelAnswer: { en: 'Model answer (verbatim)', de: 'Antwort des Modells (wörtlich)' },
  customModelNoAnswer: {
    en: 'The model returned no text at all.',
    de: 'Das Modell hat überhaupt keinen Text geliefert.'
  },
  customModelMeta: {
    en: '{n} attempt(s) · finish: {finish} · reasoning: {reasoning} characters',
    de: '{n} Versuch(e) · finish: {finish} · Denken: {reasoning} Zeichen'
  },
  zdrHead: { en: 'Privacy', de: 'Datenschutz' },
  zdrLabel: {
    en: 'Zero-data-retention providers only',
    de: 'Nur Anbieter ohne datenspeicherung'
  },
  zdrNote: {
    en: 'Requests are routed only to providers that don’t store prompts (ZDR). Turning this off can make more models available — without that guarantee.',
    de: 'Anfragen gehen nur an Anbieter, die Prompts nicht speichern (Zero Data Retention). Wenn du das ausschaltest, stehen eventuell mehr Modelle zur Verfügung – ohne diese Garantie.'
  },
  obSyncingMails: { en: 'Loading emails · {n}', de: 'E-Mails werden geladen · {n}' },
  obSyncNote: {
    en: 'emails keep loading in the background — you can already continue',
    de: 'E-Mails werden im Hintergrund weiter geladen – du kannst schon fortfahren'
  },
  yourStyleHead: { en: 'Your style', de: 'Dein Stil' },
  styleSub: {
    en: 'One per address · Learned from sent emails · Stored locally',
    de: 'Einer pro Adresse · Aus gesendeten E-Mails gelernt · Lokal gespeichert'
  },
  styleIntro: {
    en: 'Every draft starts from the address you’re answering from. The owl studies each account’s sent replies — tone, greetings, sign-offs, language — and writes accordingly.',
    de: 'Jeder Entwurf beginnt bei der Adresse, von der du antwortest. Die Eule liest die gesendeten Antworten jedes Kontos – Ton, Anrede, Grußformel, Sprache – und schreibt entsprechend.'
  },
  learnFromSends: { en: 'learn from my sent emails', de: 'aus meinen gesendeten E-Mails lernen' },
  retrain: { en: 'Retrain', de: 'Neu lernen' },
  voiceRulesLabel: { en: 'Your rules for this address', de: 'Deine Regeln für diese Adresse' },
  voiceRulesPh: {
    en: 'e.g. always informal, short sentences, sign off with “Cheers, Tim”',
    de: 'z. B. immer duzen, kurze Sätze, Gruß „Viele Grüße, Tim“'
  },
  previewBtn: { en: 'Sample reply', de: 'Beispiel' },
  previewRunning: { en: 'Writing…', de: 'Schreibt…' },
  previewLabel: {
    en: 'Sample — reply to a test email',
    de: 'Beispiel – Antwort auf eine test-e-mail'
  },
  voiceRulesSaved: { en: '✓ saved', de: '✓ gespeichert' },
  reading: { en: 'Reading…', de: 'Liest…' },
  replies: { en: '{n} replies', de: '{n} Antworten' },
  updatedToday: { en: 'updated today', de: 'heute aktualisiert' },
  updatedYesterday: { en: 'updated yesterday', de: 'gestern aktualisiert' },
  updatedDaysAgo: { en: 'updated {n} days ago', de: 'vor {n} Tagen aktualisiert' },
  // Honestly failed relearning (Design 3e) — reasons for ok:false
  voiceNoSent: {
    en: 'no sent replies to learn from yet',
    de: 'noch keine gesendeten Antworten zum Lernen'
  },
  voiceBlockedNoKey: {
    en: 'writing runs on OpenRouter and no key is stored — add one, or pick another provider for Writing in Settings → AI',
    de: 'Das Schreiben läuft über OpenRouter und es ist kein Schlüssel hinterlegt – hinterlege einen oder wähle unter Einstellungen → KI einen anderen Anbieter fürs Schreiben'
  },
  voiceBlockedLocalOnly: {
    en: 'Local only is on and writing uses an external provider — pick a local one in Settings → AI',
    de: '„Nur lokal“ ist aktiv und das Schreiben nutzt einen externen Anbieter – wähle einen lokalen unter Einstellungen → KI'
  },
  voiceBlockedNoModel: {
    en: 'no writing model chosen — pick one in Settings → AI',
    de: 'kein Schreibmodell gewählt – wähle eins unter Einstellungen → KI'
  },
  voiceBlockedNoProfile: {
    en: 'the writing provider no longer exists — pick one in Settings → AI',
    de: 'den Schreib-Anbieter gibt es nicht mehr – wähle einen unter Einstellungen → KI'
  },
  noProfileYet: {
    en: 'not learned yet — press RETRAIN',
    de: 'noch nicht gelernt – drück NEU LERNEN'
  },
  tryIt: { en: 'Try it', de: 'Probier es aus' },
  tryItLine: {
    en: 'Pick any thread in the inbox, press {v} — the reply arrives in that address’s voice.',
    de: 'Wähl im Posteingang eine Unterhaltung aus und drück {v} – die Antwort kommt im Stil dieser Adresse.'
  },
  styleFootnote: {
    en: 'Learned locally. Delete a style any time — the owl forgets politely.',
    de: 'Lokal gelernt. Du kannst einen Stil jederzeit löschen – die Eule vergisst höflich.'
  },
  intelligence: { en: 'AI', de: 'KI' },
  intelSub: {
    en: 'Your keys, your servers · Calls go straight to the provider you choose · Nothing passes through us',
    de: 'Eigene Schlüssel, eigene Server · Anfragen gehen direkt an den gewählten Anbieter · Nichts läuft über uns'
  },
  orKeyHead: { en: 'OpenRouter key', de: 'OpenRouter-Schlüssel' },
  save: { en: 'Save', de: 'Speichern' },
  orNoKey: {
    en: 'no key yet — scanning & drafting are paused until you add one',
    de: 'noch kein Schlüssel – Scannen & Entwerfen pausieren, bis du einen hinterlegst'
  },
  orSaved: {
    en: '✓ saved · sk-or-•••• — in the macOS keychain, it never leaves this machine',
    de: '✓ gespeichert · sk-or-•••• – im macOS-Schlüsselbund, verlässt diesen Rechner nie'
  },
  modelScan: { en: 'Model — inbox scanning', de: 'Modell – Posteingang scannen' },
  modelScanSub: {
    en: 'gists · tasks · reply tracking, on every email — cheap wins',
    de: 'Kurzfassungen · Aufgaben · Nachverfolgung unbeantworteter E-Mails – hier gewinnt günstig'
  },
  modelWrite: { en: 'Model — writing', de: 'Modell – schreiben' },
  modelWriteSub: {
    en: 'your drafts, your nudges — quality wins',
    de: 'deine Entwürfe, deine Stupser – hier gewinnt Qualität'
  },
  modelStt: { en: 'Model — dictation', de: 'Modell – Diktat' },
  modelSttSub: {
    en: 'turns your voice into the idea — audio-capable models',
    de: 'macht aus Gesprochenem deinen Entwurf – Modelle mit Audio-Eingabe'
  },
  toastSttModel: {
    en: 'Dictation now transcribed by {model}',
    de: 'Diktat wird jetzt von {model} transkribiert'
  },
  accountColor: { en: 'Color', de: 'Farbe' },
  // Privacy default flipped (Design 3b): block until the user allows
  privacyHead: { en: 'Privacy', de: 'Privatsphäre' },
  imagesBlockToggle: {
    en: 'block remote images until I allow them',
    de: 'externe Bilder blockieren, bis ich sie erlaube'
  },
  imagesBlockNote: {
    en: 'per-sender allow remembers your choice',
    de: 'Freigaben pro Absender merkt sich die Eule'
  },
  imagesVerifiedToggle: {
    en: 'only trust allowed senders when verified',
    de: 'Freigaben nur für bestätigte Absender'
  },
  imagesVerifiedNote: {
    en: 'images load automatically only if the server confirmed the sender (DMARC/DKIM)',
    de: 'Bilder laden nur automatisch, wenn der Server den Absender bestätigt hat (DMARC/DKIM)'
  },
  linkTrackingToggle: {
    en: 'remove tracking from links',
    de: 'Tracking aus Links entfernen'
  },
  linkTrackingNote: {
    en: 'strips utm_*, fbclid and similar before the browser opens',
    de: 'entfernt utm_*, fbclid und Ähnliches, bevor der Browser öffnet'
  },
  notifyHideToggle: {
    en: 'hide sender and subject in notifications',
    de: 'Absender und Betreff in Benachrichtigungen ausblenden'
  },
  notifyHideNote: {
    en: 'keeps email content off the lock screen',
    de: 'hält E-Mail-Inhalte vom Sperrbildschirm fern'
  },
  intelFootnote: {
    en: 'No key? Email still works — the owl just sleeps: no gists, no drafts, no counting.',
    de: 'Kein Schlüssel? E-Mail funktioniert trotzdem – nur die Eule schläft: keine Kurzfassungen, keine Entwürfe, kein Zählen.'
  },

  // ── AI providers (profiles), task assignment, Local only ──
  profilesHead: { en: 'AI providers', de: 'KI-Anbieter' },
  profilesSub: {
    en: 'OpenRouter or any OpenAI-compatible server — Ollama, LM Studio, vLLM, LiteLLM …',
    de: 'OpenRouter oder jeder OpenAI-kompatible Server – Ollama, LM Studio, vLLM, LiteLLM …'
  },
  profileLocal: { en: 'Local', de: 'Lokal' },
  profileExternal: { en: 'External', de: 'Extern' },
  profileManaged: { en: 'Organization', de: 'Organisation' },
  profileManagedNote: {
    en: 'Provided by your organization: URL, API style and name are fixed. Only the key can be changed.',
    de: 'Von deiner Organisation bereitgestellt: URL, API-Stil und Name sind fest vorgegeben. Nur der Schlüssel lässt sich ändern.'
  },
  profileName: { en: 'Name', de: 'Name' },
  profileUrl: { en: 'Base URL', de: 'Basis-URL' },
  profileStyle: { en: 'API style', de: 'API-Stil' },
  profileStyleChat: { en: 'OpenAI Chat Completions', de: 'OpenAI Chat Completions' },
  profileStyleResponses: { en: 'OpenAI Responses', de: 'OpenAI Responses' },
  profileKey: { en: 'API key', de: 'API-Schlüssel' },
  profileKeyPh: { en: 'optional', de: 'optional' },
  profileKeySaved: {
    en: '✓ saved — type to replace',
    de: '✓ gespeichert – zum Ersetzen einfach tippen'
  },
  profileNoKey: { en: 'no key saved', de: 'kein Schlüssel gespeichert' },
  profileKeyRemove: { en: 'remove key', de: 'Schlüssel entfernen' },
  profileIsLocal: { en: 'Runs locally or on-prem', de: 'Läuft lokal oder im eigenen Netzwerk' },
  profileIsLocalNote: {
    en: 'Counts as local for “Local only”. Suggested from the address — you decide.',
    de: 'Zählt bei „Nur lokal“ als lokal. Vorschlag anhand der Adresse – du entscheidest.'
  },
  profileTest: { en: 'Test connection', de: 'Verbindung testen' },
  profileTestOk: {
    en: '✓ connected — {n} models · {ms} ms',
    de: '✓ verbunden – {n} Modelle · {ms} ms'
  },
  profileAdd: { en: '+ add provider', de: '+ Anbieter hinzufügen' },
  profileEdit: { en: 'edit', de: 'bearbeiten' },
  profileClose: { en: 'close', de: 'schließen' },
  profileDelete: { en: 'delete provider', de: 'Anbieter löschen' },
  profileBlockedLocalOnly: { en: 'blocked — Local only', de: 'gesperrt (Nur lokal)' },
  toastProfileSaved: { en: '✓ {name} saved', de: '✓ {name} gespeichert' },
  taskProvider: { en: 'Provider', de: 'Anbieter' },
  taskBlockedLocalOnly: {
    en: 'External provider — paused while Local only is on. Pick a local one.',
    de: 'Externer Anbieter – pausiert, solange „Nur lokal“ aktiv ist. Wähle einen lokalen.'
  },
  taskBlockedNoKey: {
    en: 'No key yet — this task is paused until you add one.',
    de: 'Noch kein Schlüssel – diese Aufgabe ist pausiert, bis du einen hinterlegst.'
  },
  taskBlockedNoModel: {
    en: 'No model chosen yet — pick one below.',
    de: 'Noch kein Modell gewählt – wähle unten eins aus.'
  },
  taskBlockedNoProfile: {
    en: 'This provider no longer exists — pick another.',
    de: 'Diesen Anbieter gibt es nicht mehr – wähle einen anderen.'
  },
  sttProviderApple: {
    en: 'Apple speech recognition — on this Mac',
    de: 'Apple-Spracherkennung – auf diesem Mac'
  },
  taskAppleNote: {
    en: 'Runs on this Mac — no model, no key, no cost.',
    de: 'Läuft auf diesem Mac – ohne Modell, ohne Schlüssel, ohne Kosten.'
  },
  toastTaskProfile: { en: 'Now using {name}', de: 'Verwendet jetzt {name}' },
  modelsFrom: { en: 'models from {name}', de: 'Modelle von {name}' },
  modelListSkipped: {
    en: 'Local only: the model list is not fetched automatically.',
    de: 'Nur lokal: Die Modellliste wird nicht automatisch abgerufen.'
  },
  modelListLoad: { en: 'Load model list', de: 'Modellliste laden' },
  modelPick: { en: 'choose a model…', de: 'Modell wählen…' },
  modelFreeText: { en: 'or type a model id…', de: 'oder Modell-ID eingeben…' },
  localOnlyHead: { en: 'Local only', de: 'Nur lokal' },
  localOnlyLabel: {
    en: 'Keep AI and lookups on this device',
    de: 'KI und abrufe nur auf diesem Gerät'
  },
  localOnlyNote: {
    en: 'AI uses only providers marked local. Nothing is fetched automatically from the internet: no update check, no model catalog, no search-model download, no remote images. Your mail servers and sign-in are not affected.',
    de: 'Die KI nutzt nur Anbieter, die als lokal markiert sind. Aus dem Internet wird nichts automatisch geladen: keine Update-Prüfung, kein Modellkatalog, kein Download des Suchmodells, keine externen Bilder. Deine Mailserver und die Anmeldung sind davon nicht betroffen.'
  },
  localOnlyBadge: { en: 'Local only', de: 'Nur lokal' },
  localOnlyBadgeTip: {
    en: 'Local only is on — click for settings',
    de: '„Nur lokal“ ist aktiv – ein Klick öffnet die Einstellungen'
  },
  toastLocalOnlyOn: {
    en: 'Local only is on — AI and lookups stay on this device',
    de: '„Nur lokal“ ist an – KI und Abrufe bleiben auf diesem Gerät'
  },
  toastLocalOnlyOff: { en: 'Local only is off', de: '„Nur lokal“ ist aus' },
  onDemandHead: { en: 'On demand', de: 'Auf Anfrage' },
  onDemandNote: {
    en: 'These run by themselves in the background. With Local only they wait for your click.',
    de: 'Das läuft sonst von selbst im Hintergrund. Mit „Nur lokal“ wartet es auf deinen Klick.'
  },
  onDemandNoteLocal: {
    en: 'Local only is on — nothing below runs by itself. Use the buttons when you want it.',
    de: '„Nur lokal“ ist an – nichts davon läuft von selbst. Nutze die Schaltflächen, wenn du es brauchst.'
  },
  updatesHead: { en: 'Updates', de: 'Updates' },
  updateCheckBtn: { en: 'Check for updates', de: 'Auf Updates prüfen' },
  updateUpToDate: { en: 'You are up to date.', de: 'Du bist auf dem neuesten Stand.' },
  updateDownloading: { en: 'Downloading version {v}…', de: 'Version {v} wird geladen …' },
  updateReady: {
    en: 'Version {v} is ready and installs when you quit.',
    de: 'Version {v} ist bereit und wird beim Beenden installiert.'
  },
  updateRestart: { en: 'Restart to update', de: 'Neu starten und aktualisieren' },
  updatesInstalled: { en: 'Installed: version {v}', de: 'Installiert: Version {v}' },
  updatesAutoToggle: {
    en: 'Check for updates automatically',
    de: 'Automatisch nach Updates suchen'
  },
  updatesAutoNote: {
    en: 'at launch and every 6 hours; installs when you quit',
    de: 'beim Start und alle 6 Stunden; installiert beim Beenden'
  },
  updatesPrivacyNote: {
    en: 'The check asks the release server (GitHub) whether a newer version exists and downloads it in the background. The server sees your IP address, nothing about your accounts or email. An update only installs if it carries the same Apple developer signature as this app.',
    de: 'Die Prüfung fragt beim Release-Server (GitHub) nach einer neueren Version und lädt sie im Hintergrund. Der Server sieht deine IP-Adresse, nichts über deine Konten oder E-Mails. Ein Update wird nur installiert, wenn es dieselbe Apple-Entwicklersignatur trägt wie diese App.'
  },
  updatesAutoLocalOnly: {
    en: 'off while Local only is on; "Check for updates" still works',
    de: 'aus, solange „Nur lokal“ an ist; „Auf Updates prüfen“ funktioniert weiterhin'
  },
  embedHead: { en: 'Search model', de: 'Suchmodell' },
  embedReady: {
    en: 'ready — semantic search on ({n}/{total} emails indexed)',
    de: 'bereit – semantische Suche aktiv ({n}/{total} E-Mails indexiert)'
  },
  embedMissing: {
    en: 'not downloaded yet — it loads by itself, or start it now',
    de: 'noch nicht geladen – wird automatisch geladen, oder starte es jetzt'
  },
  embedMissingLocal: {
    en: 'not downloaded — search uses full text only',
    de: 'nicht geladen – die Suche nutzt nur Volltext'
  },
  embedDownload: { en: 'Download search model (~120 MB)', de: 'Suchmodell laden (~120 MB)' },
  embedDownloading: { en: 'Downloading…', de: 'Lädt…' },
  toastEmbedReady: {
    en: '✓ Search model ready — indexing starts',
    de: '✓ Suchmodell bereit – Indexierung startet'
  },

  // ── Rules (Design 3c — Letterpress) ──
  rulesHead: { en: 'Rules', de: 'Regeln' },
  rulesSub: {
    en: 'describe it in a sentence — the owl builds the rule',
    de: 'beschreibe sie in einem Satz – die Eule baut die Regel'
  },
  rulesPlaceholder: {
    en: 'e.g. “always archive Hetzner invoices and make a task”',
    de: 'z. B. „Hetzner-Rechnungen immer archivieren und als Aufgabe anlegen“'
  },
  rulesDraftBtn: { en: 'Draft — ↵', de: 'Vorschlag – ↵' },
  rulesDrafting: { en: 'Thinking…', de: 'Denkt nach…' },
  rulesShowJson: { en: 'Show rule JSON ▸', de: 'Regel-JSON anzeigen ▸' },
  rulesHideJson: { en: 'Hide rule JSON ▾', de: 'Regel-JSON ausblenden ▾' },
  rulesActivate: { en: 'Activate rule', de: 'Regel aktivieren' },
  rulesDiscard: { en: 'Discard', de: 'Verwerfen' },
  rulesActive: { en: 'Active', de: 'Aktiv' },
  rulesInactive: { en: 'Inactive', de: 'Inaktiv' },
  rulesHits: { en: '{n} hits so far', de: 'bisher {n} Treffer' },
  rulesDelete: { en: 'Delete rule', de: 'Regel löschen' },
  rulesEmpty: {
    en: 'No rules yet. Describe one above — the owl builds it.',
    de: 'Noch keine Regeln. Beschreibe oben eine – die Eule baut daraus eine feste Regel.'
  },
  syncRangeLabel: { en: 'Sync range', de: 'Sync-Zeitraum' },
  syncRangeStd: {
    en: 'Default — 90 days (search: 6 months)',
    de: 'Standard – 90 Tage (Suche: 6 Monate)'
  },
  syncRange30: { en: 'Last 30 days', de: 'Letzte 30 Tage' },
  syncRange90: { en: 'Last 90 days', de: 'Letzte 90 Tage' },
  syncRange365: { en: 'Last year', de: 'Letztes Jahr' },
  syncRangeAll: { en: 'Everything', de: 'Alles' },
  syncRangeDays: { en: '{n} days', de: '{n} Tage' },
  toastSyncRange: {
    en: 'Sync range saved — adjusting in the background',
    de: 'Zeitraum gespeichert – wird im Hintergrund angepasst'
  },
  notSpamBtn: { en: 'Not spam → inbox', de: 'Kein Spam → Posteingang' },
  cmdFolderInbox: { en: 'Folder: Inbox', de: 'Ordner: Posteingang' },
  cmdFolderSent: { en: 'Folder: Sent', de: 'Ordner: Gesendet' },
  cmdSig: { en: 'Edit signature', de: 'Signatur bearbeiten' },
  cmdSigNote: { en: 'builder \u00b7 image', de: 'Baukasten \u00b7 Bild' },
  setSig: { en: 'Signature', de: 'Signatur' },
  setSigSub: { en: 'builder \u00b7 one per address', de: 'Baukasten \u00b7 eine pro Adresse' },
  sigHead: { en: 'Signature builder.', de: 'Signatur-Baukasten.' },
  sigSub: {
    en: 'ONE SIGNATURE PER ADDRESS \u00b7 THE OWL APPENDS IT ON SEND',
    de: 'EINE SIGNATUR PRO ADRESSE \u00b7 DIE EULE H\u00c4NGT SIE BEIM SENDEN AN'
  },
  sigBlocks: { en: 'Blocks', de: 'Bausteine' },
  sigBlocksHint: { en: 'click to add or remove', de: 'zum Hinzufügen oder Entfernen anklicken' },
  sigShape: { en: 'Shape', de: 'Form' },
  sigShapeCircle: { en: 'Circle', de: 'Kreis' },
  sigShapeRounded: { en: 'Rounded', de: 'Abgerundet' },
  sigShapeRect: { en: 'Square', de: 'Eckig' },
  sigPosLeft: { en: 'Left', de: 'Links' },
  sigPosTop: { en: 'On top', de: 'Oben' },
  sigPosBottom: { en: 'Below', de: 'Unten' },
  sigOrder: { en: 'Arrangement', de: 'Anordnung' },
  sigOrderHint: {
    en: 'edit text inline \u00b7 reorder with arrows',
    de: 'Text direkt bearbeiten \u00b7 mit Pfeilen sortieren'
  },
  sigPreview: { en: 'Preview', de: 'Vorschau' },
  sigPreviewSub: {
    en: 'as recipients of {addr} will see it',
    de: 'so sehen es die Empfänger von {addr}'
  },
  sigPreviewBody: {
    en: '… I will get back to you on Thursday with the details.',
    de: '… ich melde mich am Donnerstag mit den Details.'
  },
  sigImgHint: { en: 'click or drop an image', de: 'Bild anklicken oder hineinziehen' },
  sigImgBorder: { en: 'Border', de: 'Rahmen' },
  sigImgPadding: { en: 'Padding', de: 'Abstand' },
  sigImgBackground: { en: 'Background', de: 'Hintergrund' },
  sigImgBackgroundTransparent: { en: 'Transparent', de: 'Transparent' },
  // Curated swatches instead of the OS color picker (Design 3f)
  sigSwatchPaper: { en: 'Paper', de: 'Papier' },
  sigSwatchPastel: { en: 'Pastel {hex}', de: 'Pastell {hex}' },
  sigSwatchInk: { en: 'Ink', de: 'Tinte' },
  sigSwatchCustom: { en: 'Saved color {hex}', de: 'Gespeicherte Farbe {hex}' },
  sigImgFootnote: {
    en: 'With an image the email is sent as HTML · Without one, as plain text',
    de: 'Mit Bild wird die E-Mail als HTML gesendet · Ohne Bild als reiner Text'
  },
  sigGreetingFootnote: {
    en: 'The closing line comes from your learned style, not from the signature.',
    de: 'Die Grußformel stammt aus deinem gelernten Stil, nicht aus der Signatur.'
  },
  sigBlock_name: { en: 'Name', de: 'Name' },
  sigBlock_title: { en: 'Title', de: 'Position' },
  sigBlock_studio: { en: 'Company', de: 'Firma' },
  sigBlock_phone: { en: 'Phone', de: 'Telefon' },
  sigBlock_website: { en: 'Website', de: 'Webseite' },
  sigBlock_address: { en: 'Address', de: 'Anschrift' },
  sigBlock_claim: { en: 'Tagline', de: 'Slogan' },
  sigBlock_rule: { en: 'Divider', de: 'Trennlinie' },
  sigBlock_img: { en: 'Image', de: 'Bild' },
  cmdFolderSpam: { en: 'Folder: Spam', de: 'Ordner: Spam' },
  cmdFolderSpamNote: { en: 'the owl pre-sorts', de: 'die Eule sortiert vor' },
  toName: { en: 'To: {name}', de: 'An: {name}' },
  quoteShow: { en: 'show earlier messages', de: 'frühere Nachrichten anzeigen' },
  quoteHide: { en: 'hide earlier messages', de: 'frühere Nachrichten ausblenden' },
  mailAttachmentOne: { en: '1 attachment', de: '1 Anhang' },
  mailAttachmentMany: { en: '{count} attachments', de: '{count} Anhänge' },
  mailAttachmentsLoading: { en: 'Loading attachments', de: 'Anhänge werden geladen' },
  mailAttachmentsTotal: { en: 'Total {size}', de: 'Gesamt {size}' },
  mailAttachmentUnknown: { en: 'Unnamed attachment', de: 'Unbenannter Anhang' },
  mailAttachmentSave: { en: 'Save', de: 'Speichern' },
  mailAttachmentSaving: { en: 'Saving', de: 'Wird gespeichert' },
  mailAttachmentSaved: { en: 'Saved', de: 'Gespeichert' },
  mailAttachmentRetry: { en: 'Try again', de: 'Nochmal' },
  mailAttachmentSaveAria: { en: 'Save attachment {filename}', de: 'Anhang {filename} speichern' },
  mailAttachmentSavedToast: { en: 'Saved: {filename}', de: 'Gespeichert: {filename}' },
  mailAttachmentSaveFailed: {
    en: 'Could not save {filename}',
    de: '{filename} konnte nicht gespeichert werden'
  },
  mailAttachmentTypePdf: { en: 'PDF document', de: 'PDF-Dokument' },
  mailAttachmentTypeImage: { en: 'Image', de: 'Bild' },
  mailAttachmentTypeDocument: { en: 'Document', de: 'Dokument' },
  mailAttachmentTypeSpreadsheet: { en: 'Spreadsheet', de: 'Tabelle' },
  mailAttachmentTypePresentation: { en: 'Presentation', de: 'Präsentation' },
  mailAttachmentTypeCalendar: { en: 'Calendar', de: 'Kalender' },
  mailAttachmentTypeArchive: { en: 'Archive', de: 'Archiv' },
  mailAttachmentTypeAudio: { en: 'Audio', de: 'Audio' },
  mailAttachmentTypeVideo: { en: 'Video', de: 'Video' },
  mailAttachmentTypeText: { en: 'Text file', de: 'Textdatei' },
  mailAttachmentTypeFile: { en: 'File', de: 'Datei' },
  composeHead: { en: 'New email', de: 'Neue E-Mail' },
  composeSub: {
    en: 'The owl writes in this address’s voice',
    de: 'Die Eule schreibt im Stil dieser Adresse'
  },
  composeToPh: { en: 'name or address…', de: 'Name oder Adresse…' },
  composeSubjectPh: { en: 'what is it about?', de: 'worum geht’s?' },
  composeDictationPolished: {
    en: '✓ Dictation lightly polished',
    de: '✓ Diktat leicht geglättet'
  },
  composeIdeaDrafted: {
    en: '✓ Drafted from your idea',
    de: '✓ Aus deiner idee formuliert'
  },
  composeFormatting: { en: 'formatting', de: 'Formatierung' },
  composeHideFormatting: { en: 'Hide formatting', de: 'Formatierung ausblenden' },
  composeBold: { en: 'Bold', de: 'Fett' },
  composeItalic: { en: 'Italic', de: 'Kursiv' },
  composeUnderline: { en: 'Underline', de: 'Unterstrichen' },
  composeFontSize: { en: 'Font size', de: 'Schriftgröße' },
  composeSizeSmall: { en: 'Small', de: 'Klein' },
  composeSizeNormal: { en: 'Normal', de: 'Normal' },
  composeSizeLarge: { en: 'Large', de: 'Groß' },
  composeLink: { en: 'link', de: 'Link' },
  composeApply: { en: 'Apply', de: 'Übernehmen' },
  composerListening: { en: 'Recording', de: 'Aufnahme läuft' },
  composerStopRecording: { en: 'Stop recording', de: 'Aufnahme stoppen' },
  composerNewPlaceholder: {
    en: 'Write your message, notes, or an instruction…',
    de: 'Schreib deine Nachricht, Stichpunkte oder eine Anweisung…'
  },
  composerReplyPlaceholder: {
    en: 'Write your reply, notes, or an instruction…',
    de: 'Schreib deine Antwort, Stichpunkte oder eine Anweisung…'
  },
  replyScopeLabel: { en: 'Reply to', de: 'Antwort an' },
  replyAllToggle: { en: 'Reply all', de: 'Allen antworten' },
  replyAllPlus: { en: '+{N}', de: '+{N}' },
  replyExtraAria: {
    en: 'Add recipients (to/CC/BCC)',
    de: 'Weitere Empfänger hinzufügen (An/CC/BCC)'
  },
  replyExtraTo: { en: '+To', de: '+An' },
  replyDropRecipient: {
    en: 'Do not reply to {addr}',
    de: 'Nicht an {addr} antworten'
  },
  replyRestoreRecipients: {
    en: 'Restore the removed recipients',
    de: 'Entfernte Empfänger wiederherstellen'
  },
  replyNoRecipient: {
    en: 'nobody — add a recipient with +',
    de: 'niemand – füge über + einen Empfänger hinzu'
  },
  replyAllToggleAria: {
    en: 'reply to all — {n} more recipients',
    de: 'allen antworten – {n} weitere Empfänger'
  },
  sendToN: { en: 'Send to {n}', de: 'An {n} senden' },
  toastReplyAllAlone: {
    en: 'No other recipients — the reply goes to the sender.',
    de: 'Keine weiteren Empfänger – die Antwort geht an den Absender.'
  },
  composerTranscribing: { en: 'Processing dictation', de: 'Diktat wird verarbeitet' },
  composerKeepsText: { en: 'Your text stays in place', de: 'Dein Text bleibt erhalten' },
  composerGenerating: { en: 'The owl is writing', de: 'Die Eule formuliert' },
  composerThinking: { en: 'The owl is thinking', de: 'Die Eule denkt nach' },
  composerThinkingNote: {
    en: 'A local thinking model — this can take a minute. Your text stays in place.',
    de: 'Ein lokales Modell denkt nach – das kann eine Minute dauern. Dein Text bleibt erhalten.'
  },
  composerNoRecording: {
    en: 'No usable recording was found. You can keep typing.',
    de: 'Es wurde keine brauchbare Aufnahme erkannt. Du kannst einfach weiterschreiben.'
  },
  composerGenerationError: {
    en: 'The owl did not return a draft. Your original text is still here.',
    de: 'Die Eule hat keinen Entwurf geliefert. Dein ursprünglicher Text ist noch da.'
  },
  composerDictationInserted: { en: '✓ Dictation inserted', de: '✓ Diktat eingefügt' },
  composerGenerated: { en: '✓ Written from your text', de: '✓ Aus deinem Text formuliert' },
  composerRetry: { en: 'Try again', de: 'Erneut versuchen' },
  composerDismiss: { en: 'Dismiss', de: 'Schließen' },
  composerRestoreOriginal: { en: 'Restore original', de: 'Original wiederherstellen' },
  composerSendReply: { en: 'Send reply', de: 'Antwort senden' },
  composerSendMessage: { en: 'Send email', de: 'E-Mail senden' },
  composerSending: { en: 'Sending…', de: 'Wird gesendet…' },
  composerGenerate: { en: 'Let the owl write it', de: 'Lass die Eule schreiben' },
  composerDictate: { en: 'Dictate', de: 'Diktieren' },
  composerFormat: { en: 'Format', de: 'Format' },
  composerDiscard: { en: 'Discard draft', de: 'Entwurf verwerfen' },
  composerClose: { en: 'Close', de: 'Schließen' },
  composerAttachShort: { en: 'Attach', de: 'Anhängen' },
  composerToolbarAria: { en: 'Send and writing tools', de: 'Senden und Schreibwerkzeuge' },
  composerGenerateHint: {
    en: 'Write a few words first, the owl turns them into a reply',
    de: 'Schreib erst ein paar Stichworte, die Eule macht daraus eine Antwort'
  },
  replyThreadBelow: { en: 'Conversation', de: 'Verlauf' },
  railCollapse: { en: 'Hide the owl', de: 'Eule ausblenden' },
  toastInvalidLink: {
    en: 'Please enter a valid web or email address',
    de: 'Bitte gib eine gültige Web- oder E-Mail-Adresse ein'
  },
  toastNoRecipient: { en: 'Add at least one recipient', de: 'Gib mindestens einen Empfänger an' },
  toastNoIdea: {
    en: 'Type or dictate the idea first — ⌘J turns it into the email.',
    de: 'Gib zuerst die Idee ein oder diktiere sie – ⌘J macht daraus die E-Mail.'
  },
  toggleListLabel: { en: 'show/hide list', de: 'Liste ein-/ausblenden' },
  toggleRailLabel: { en: 'show/hide the owl', de: 'Eule ein-/ausblenden' },
  loading: { en: 'loading…', de: 'lädt…' },

  // ── Spell checking ──
  followupRadarHead: { en: 'Follow-up radar', de: 'Nachfass-Radar' },
  followupRadarSub: {
    en: 'when unanswered sent emails appear under WAITING',
    de: 'ab wann unbeantwortete gesendete E-Mails unter AUSSTEHEND erscheinen'
  },
  followupDays: { en: '{n} days silent', de: '{n} Tage ohne Antwort' },
  followupFewer: { en: 'Fewer days', de: 'Weniger Tage' },
  followupMore: { en: 'More days', de: 'Mehr Tage' },
  followupWindowNote: {
    en: 'window 3–21 days · applies at the next scan',
    de: 'Spanne 3–21 Tage · gilt ab dem nächsten Scan'
  },
  spellIgnore: { en: 'Ignore', de: 'Ignorieren' },
  spellNoSuggestions: { en: 'no suggestions', de: 'keine Vorschläge' },

  // Rules with AI condition
  ruleAiCondition: { en: 'AI condition', de: 'KI-Bedingung' },
  ruleAiNeedsModel: {
    en: 'Needs a decision model (Settings → AI) — skipped until then.',
    de: 'Braucht ein Entscheidungsmodell (Einstellungen → KI) – wird bis dahin übersprungen.'
  }
} as const
