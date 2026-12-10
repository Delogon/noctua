export const ONBOARDING_STRINGS = {
  // ── Account dialog (onboarding) ──
  addAccountTitle: { en: 'Add account', de: 'Konto hinzufügen' },
  addImapGeneric: { en: 'Other provider (IMAP)', de: 'Anderer Anbieter (IMAP)' },
  addMicrosoftButton: { en: 'Sign in with Microsoft', de: 'Mit Microsoft anmelden' },
  addMicrosoftNote: {
    en: 'You sign in with Microsoft in your browser — Noctua never sees your password. Works with Hotmail, Outlook.com and Live addresses.',
    de: 'Du meldest dich in deinem Browser bei Microsoft an – Noctua sieht dein Passwort nie. Funktioniert mit Hotmail-, Outlook.com- und Live-Adressen.'
  },
  addGoogleButton: { en: 'Sign in with Google', de: 'Mit Google anmelden' },
  addGoogleNote: {
    en: 'You sign in with Google in your browser — Noctua never sees your password, and no app password is needed.',
    de: 'Du meldest dich in deinem Browser bei Google an – Noctua sieht dein Passwort nie. Ein App-Passwort brauchst du nicht mehr.'
  },
  addSyncRangeLabel: { en: 'How far back should we sync?', de: 'Wie weit zurück synchronisieren?' },
  addSyncDefault: {
    en: 'Default — last 90 days (search: 6 months)',
    de: 'Standard – letzte 90 Tage (Suche: 6 Monate)'
  },
  addSync30: { en: 'Last 30 days', de: 'Letzte 30 Tage' },
  addSync90: { en: 'Last 90 days', de: 'Letzte 90 Tage' },
  addSync365: { en: 'Last year', de: 'Letztes Jahr' },
  addSyncAll: { en: 'Everything', de: 'Alles' },
  addLoginFailed: { en: 'Sign-in failed', de: 'Anmeldung fehlgeschlagen' },
  addWaitingForBrowser: {
    en: 'Waiting for browser sign-in…',
    de: 'Warte auf die Anmeldung im Browser…'
  },
  addBrowserTabNote: {
    en: 'A browser tab has opened. Sign in and approve there — this window waits for you.',
    de: 'Im Browser wurde ein Tab geöffnet. Melde dich dort an und erteile die Freigabe – dieses Fenster wartet so lange.'
  },
  addEmailPh: { en: 'Email address', de: 'E-Mail-Adresse' },
  addPasswordPh: { en: 'Password', de: 'Passwort' },
  addImapHostPh: { en: 'IMAP host', de: 'IMAP-Host' },
  addSmtpHostPh: { en: 'SMTP host', de: 'SMTP-Host' },
  addPortPh: { en: 'Port', de: 'Port' },
  addConnectionFailed: { en: 'Connection failed', de: 'Verbindung fehlgeschlagen' },
  addChecking: { en: 'Checking connection…', de: 'Verbindung wird geprüft…' },
  addConnect: { en: 'Connect', de: 'Verbinden' },

  // ── Onboarding ──
  obTagline: {
    en: 'Email, with an owl on your shoulder',
    de: 'E-Mail mit einer Eule auf der schulter'
  },
  obIntro: {
    en: 'It reads with you, drafts in your voice, remembers who owes you a reply, and turns requests into tasks. You keep your hands on the keyboard — or just talk.',
    de: 'Sie liest mit, entwirft Antworten in deinem Stil, merkt sich, wer dir noch eine Antwort schuldet, und verwandelt Bitten in Aufgaben. Deine Hände bleiben auf der Tastatur – oder du sprichst einfach.'
  },
  obConnectCta: { en: 'Connect an email account — ↵', de: 'E-Mail-Konto verbinden – ↵' },
  obSkip: { en: 'skip for now', de: 'vorerst überspringen' },
  obStep2: { en: 'Step 2 of 4', de: 'Schritt 2 von 4' },
  obStep3: { en: 'Step 3 of 4 — the owl’s eyes', de: 'Schritt 3 von 4 – die Augen der Eule' },
  obStep4: { en: 'Step 4 of 4 — your voice', de: 'Schritt 4 von 4 – dein Stil' },
  obConnectHead: { en: 'Connect your email accounts', de: 'Verbinde deine E-Mail-Konten' },
  obConnectSub: {
    en: 'Noctua works with Gmail, Outlook and any IMAP account. Everything is indexed locally.',
    de: 'Noctua versteht Gmail, Outlook und IMAP. Alles wird lokal indexiert.'
  },
  obConnect: { en: 'Connect', de: 'Verbinden' },
  obConnected: { en: 'Connected', de: 'Verbunden' },
  obContinue: { en: 'Continue — ↵', de: 'Weiter – ↵' },
  obNothingLeaves: { en: 'nothing leaves your machine', de: 'nichts verlässt deinen Rechner' },
  obNConnected: { en: '{n} connected — indexed locally', de: '{n} verbunden – lokal indexiert' },
  obVoiceHead: { en: 'The owl learns your voice', de: 'Die Eule lernt deinen Stil' },
  obVoiceSub: {
    en: 'It studies what you’ve sent — per address — so drafts sound like you, not like a machine.',
    de: 'Sie liest, was du bisher gesendet hast – pro Adresse –, damit Entwürfe nach dir klingen und nicht nach Maschine.'
  },
  obReading: { en: 'reading your sent replies…', de: 'liest deine gesendeten Antworten…' },
  obDone: { en: 'Done', de: 'Fertig' },
  obEnterCta: { en: 'Go to your inbox — ↵', de: 'Zum Posteingang – ↵' },
  obRetrainNote: {
    en: 'you can retrain any time under STYLE',
    de: 'du kannst den Stil jederzeit unter STIL neu lernen lassen'
  },

  // ── Onboarding — key step + paused training (Design 1b) ──
  obOrgHead: { en: 'Your organization’s AI', de: 'Die KI deiner Organisation' },
  obOrgSub: {
    en: 'Gists, tasks and drafts run on the AI profiles your organization provides. Add your key where one is needed.',
    de: 'Kurzfassungen, Aufgaben und Entwürfe laufen über die KI-Profile deiner Organisation. Hinterlege deinen Schlüssel, wo einer nötig ist.'
  },
  obOrgProfilesLabel: {
    en: 'AI profiles from your organization',
    de: 'Ki-profile deiner Organisation'
  },
  obOrgNoProfiles: {
    en: 'No AI profiles provided — the owl stays paused. You can add one in Settings → AI.',
    de: 'Keine KI-Profile bereitgestellt – die Eule bleibt pausiert. Du kannst unter Einstellungen → KI eines anlegen.'
  },
  obOrgKeySaved: { en: '✓ key saved', de: '✓ Schlüssel gespeichert' },
  obOrgNoKeyNeeded: { en: 'local — no key needed', de: 'lokal – kein Schlüssel nötig' },
  obKeyLabel: { en: 'OpenRouter API key', de: 'OpenRouter-API-Schlüssel' },
  obKeySave: { en: 'Save — ↵', de: 'Speichern – ↵' },
  obKeyFootnotePre: { en: 'no account yet? ', de: 'noch kein Konto? ' },
  obKeyFootnotePost: {
    en: ' — a few cents cover a busy week',
    de: ' – ein paar Cent reichen für eine ganze Woche'
  },
  obKeyModelsNote: {
    en: 'Models come with sensible defaults — change them anytime in settings → AI',
    de: 'Modelle haben sinnvolle vorgaben – jederzeit änderbar unter Einstellungen → KI'
  },
  obTrainCta: { en: 'Train my voice — ↵', de: 'Stil lernen – ↵' },
  obKeySkip: {
    en: 'skip — the owl sleeps until then',
    de: 'überspringen – bis dahin schläft die Eule'
  },
  obPausedNoKey: { en: 'Paused — no key', de: 'Pausiert – kein Schlüssel' },
  obFailed: { en: 'Failed —', de: 'Fehlgeschlagen –' },
  obRetry: { en: 'Retry', de: 'Erneut versuchen' },
  obPausedCallout: {
    en: 'The owl can’t read without its eyes. Add the key and training runs on its own.',
    de: 'Ohne ihre Augen kann die Eule nicht lesen. Hinterlege den Schlüssel, dann läuft das Training von allein.'
  },
  obAddKey: { en: 'Add key', de: 'Schlüssel hinterlegen' },
  obPausedFootnote: {
    en: 'email works without a key — the owl just sleeps',
    de: 'E-Mail funktioniert auch ohne Schlüssel – nur die Eule schläft'
  },

  // ── Onboarding — AI step "Where should the AI run?" (local first) ──
  obAiHead: { en: 'Where should the AI run?', de: 'Wo soll die KI laufen?' },
  obAiSub: {
    en: 'The owl reads your email to sort it and write drafts. Choose where that happens — you can change it anytime in Settings → AI.',
    de: 'Die Eule liest deine E-Mails, um sie zu sortieren und Entwürfe zu schreiben. Wähle, wo das passiert – du kannst es jederzeit unter Einstellungen → KI ändern.'
  },
  obAiLocalTitle: { en: 'Local server', de: 'Lokaler Server' },
  obAiRecommended: { en: 'Recommended', de: 'Empfohlen' },
  obAiLocalSub: {
    en: 'Ollama, LM Studio or similar on this machine — your email never leaves it.',
    de: 'Ollama, LM Studio o. Ä. auf diesem Rechner – deine E-Mails verlassen ihn nie.'
  },
  obAiAppleTitle: {
    en: 'Apple Intelligence (on this Mac)',
    de: 'Apple Intelligence (auf dem Mac)'
  },
  obAiAppleSub: {
    en: 'Sorts your inbox with Apple Intelligence, entirely on this Mac.',
    de: 'Sortiert deinen Posteingang mit Apple Intelligence, komplett auf diesem Mac.'
  },
  obAiAppleNote: {
    en: 'Drafting needs a local server or a cloud provider — add one later in Settings → AI.',
    de: 'Für Entwürfe brauchst du einen lokalen Server oder einen Cloud-Anbieter – den kannst du später unter Einstellungen → KI hinzufügen.'
  },
  obAiCloudTitle: { en: 'Cloud provider', de: 'Cloud-Anbieter' },
  obAiCloudSub: {
    en: 'OpenRouter or any OpenAI-compatible service.',
    de: 'OpenRouter oder ein anderer OpenAI-kompatibler Dienst.'
  },
  obAiCloudOther: { en: 'Other (OpenAI-compatible)', de: 'Anderer Anbieter (OpenAI-kompatibel)' },
  obAiCloudPrivacy: {
    en: 'Heads-up: with a cloud provider, the content of your emails is sent to that provider.',
    de: 'Hinweis: Bei einem Cloud-Anbieter wird der Inhalt deiner E-Mails an diesen Anbieter gesendet.'
  },
  obAiSkipTitle: {
    en: 'Skip — use Noctua as a plain email client',
    de: 'Überspringen – Noctua als reinen E-Mail-Client nutzen'
  },
  obAiSkipSub: {
    en: 'No AI for now. You can set it up later in Settings → AI.',
    de: 'Vorerst ohne KI. Du kannst sie später unter Einstellungen → KI einrichten.'
  },
  obAiDetecting: { en: 'looking for local servers…', de: 'suche nach lokalen Servern…' },
  obAiFoundLabel: { en: 'Found on this machine', de: 'Auf diesem Rechner gefunden' },
  obAiModelOne: { en: '1 model', de: '1 Modell' },
  obAiModelMany: { en: '{n} models', de: '{n} Modelle' },
  obAiKindOther: { en: 'LocalAI / vLLM', de: 'LocalAI / vLLM' },
  obAiNoneFound: {
    en: 'No local server found. Start Ollama or LM Studio, or enter its address.',
    de: 'Kein lokaler Server gefunden. Starte Ollama oder LM Studio oder gib die Adresse ein.'
  },
  obAiSearchAgain: { en: 'search again', de: 'erneut suchen' },
  obAiOtherAddress: { en: 'use another address', de: 'andere Adresse verwenden' },
  obAiUrlLabel: { en: 'Server address', de: 'Serveradresse' },
  obAiKeyOptional: { en: 'API key (optional)', de: 'API-Schlüssel (optional)' },
  obAiTest: { en: 'Test', de: 'Testen' },
  obAiTestOk: { en: '✓ connected — {n} models', de: '✓ verbunden – {n} Modelle' },
  obAiScanLabel: { en: 'Inbox scanning', de: 'Posteingang sortieren' },
  obAiWriteLabel: { en: 'Writing', de: 'Schreiben' },
  obAiModelsAuto: {
    en: 'We picked a small, fast model for scanning and your largest for writing — change them if you like.',
    de: 'Zum Sortieren haben wir ein kleines, schnelles Modell gewählt, zum Schreiben dein größtes – du kannst beides ändern.'
  },
  obAiNotLocal: {
    en: 'This address is neither on this machine nor in your network — with Local only on, it is blocked.',
    de: 'Diese Adresse liegt weder auf diesem Rechner noch in deinem Netzwerk – bei aktivem „Nur lokal“ wird sie blockiert.'
  },
  obAiDictation: { en: 'Dictation (optional)', de: 'Diktat (optional)' },
  obAiDictWhisper: { en: 'Whisper server', de: 'Whisper-Server' },
  obAiDictNone: { en: 'not now', de: 'vorerst nicht' },
  obAiWhisperUrl: { en: 'Whisper server address', de: 'Whisper-Serveradresse' },
  obAiWhisperModel: { en: 'Whisper model', de: 'Whisper-Modell' },
  obAiLocalOnly: { en: 'Local only', de: 'Nur lokal' },
  obAiLocalOnlyNote: {
    en: 'The AI then uses only local providers, and nothing is fetched from the internet automatically.',
    de: 'Die KI nutzt dann nur lokale Anbieter, und aus dem Internet wird nichts automatisch geladen.'
  },
  obAiLocalOnlyCloud: {
    en: 'With Local only on, a cloud provider stays blocked until you switch it off.',
    de: 'Bei aktivem „Nur lokal“ bleibt ein Cloud-Anbieter gesperrt, bis du es ausschaltest.'
  },
  obAiContinueSkip: { en: 'Continue without AI', de: 'Ohne KI weiter' },
  obAiPausedNoAi: { en: 'Paused — no AI', de: 'Pausiert – keine KI' },
  obAiPausedCallout: {
    en: 'The owl needs an AI to read and write. Set one up and training runs on its own.',
    de: 'Die Eule braucht eine KI zum Lesen und Schreiben. Richte eine ein, und das Training läuft von allein.'
  },
  obAiPausedCalloutApple: {
    en: 'Apple Intelligence can sort your inbox, but drafting — and so voice training — needs a local server or a cloud provider.',
    de: 'Apple Intelligence kann deinen Posteingang sortieren, aber für Entwürfe – und damit das Lernen deines Stils – brauchst du einen lokalen Server oder einen Cloud-Anbieter.'
  },
  obAiSetUp: { en: 'Set up AI', de: 'KI einrichten' },
  obAiPausedFootnote: {
    en: 'email works without AI — the owl just sleeps',
    de: 'E-Mail funktioniert auch ohne KI – nur die Eule schläft'
  }
} as const
