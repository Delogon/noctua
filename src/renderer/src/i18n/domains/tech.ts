export const TECH_STRINGS = {
  // ── Technology page: "How the owl thinks" (pipelines in pictures) ──
  cmdTech: { en: 'How the owl thinks', de: 'Wie die Eule denkt' },
  cmdTechNote: { en: 'every pipeline, one picture', de: 'jeder Ablauf als Bild' },
  techHead: { en: 'How the owl thinks', de: 'Wie die Eule denkt' },
  techSub: {
    en: 'Ten pipelines, ten pictures, one live network list · No magic, just plumbing',
    de: 'Zehn abläufe, zehn Bilder, eine live-netzwerkliste · Keine magie, nur handwerk'
  },
  techLegendSolid: { en: 'Solid — on your device', de: 'Durchgezogen – auf deinem Gerät' },
  techLegendDashed: {
    en: 'Dashed — API call to an AI profile',
    de: 'Gestrichelt – api-aufruf an ein KI-Profil'
  },
  techLegendModel: { en: '✦ — A language model', de: '✦ – Ein Sprachmodell' },
  techLegendNote: {
    en: 'Dashed lines only exist once an AI profile is set up (by default OpenRouter, with your key) — without one, the owl stays fully on paper. Which servers are actually contacted is listed at the bottom.',
    de: 'Gestrichelte Linien gibt es erst, wenn ein KI-Profil eingerichtet ist (standardmäßig OpenRouter mit deinem Schlüssel) – ohne Profil bleibt die Eule ganz auf dem Papier. Welche Server tatsächlich kontaktiert werden, steht ganz unten.'
  },

  // 01 · Triage
  techTriageTitle: { en: 'Triage — every new email', de: 'Vorsortierung – jede neue E-Mail' },
  techTriageIn: { en: 'New email', de: 'Neue E-Mail' },
  techTriageQueue: { en: 'Queue', de: 'Warteschlange' },
  techTriageBudget: { en: 'Budget guard', de: 'Budget-Wächter' },
  techTriageBudgetNote1: { en: 'Day & month', de: 'Tag & Monat' },
  techTriageBudgetNote2: { en: 'Capped', de: 'Gedeckelt' },
  techTriageModel: { en: 'Scan model', de: 'Scan-Modell' },
  techTriageModelNote: { en: 'DeepSeek · Your pick', de: 'DeepSeek · Wählbar' },
  techTriageCard: { en: 'Annotation', de: 'Anmerkung' },
  techTriageRow1: { en: 'Category — work', de: 'Kategorie – Arbeit' },
  techTriagePrio: { en: 'Priority', de: 'Priorität' },
  techTriageGist: { en: '“The gist in one line.”', de: '„Der Kern in einer Zeile.“' },
  techTriageRow4: { en: 'Reply? · Tasks · For me?', de: 'Antwort? · Aufgaben · An mich?' },
  techTriageSpam: {
    en: 'Only the inbox — spam is never read',
    de: 'Nur der Posteingang – Spam wird nie gelesen'
  },
  techTriageCap: {
    en: 'Every new inbox email gets one cheap read: category, priority, the one-liner — and whether it needs you. A budget guard caps the daily and monthly spend; when the budget is spent, the queue simply waits.',
    de: 'Jede neue E-Mail im Posteingang wird einmal günstig gelesen: Kategorie, Priorität, Zusammenfassung in einer Zeile – und ob sie dich braucht. Ein Budget-Wächter begrenzt die Kosten pro Tag und Monat; ist das Budget aufgebraucht, wartet die Warteschlange einfach.'
  },

  // 02 · Addressee detection
  techAddrTitle: { en: 'Who is actually meant', de: 'Wer wirklich gemeint ist' },
  techAddrS1: { en: '1 · Salutation', de: '1 · Anrede' },
  techAddrS1Sample: { en: '“Hi Tim,”', de: '„Hallo Tim,“' },
  techAddrMyName: { en: 'My name', de: 'Mein Name' },
  techAddrForeign: { en: 'Someone else’s name', de: 'Fremder Name' },
  techAddrNoSal: { en: 'No name · Group (“hi all”)', de: 'Kein Name · Gruppe („hallo zusammen“)' },
  techAddrS2: { en: '2 · Envelope', de: '2 · Umschlag' },
  techAddrS2Sample: { en: 'To · CC · Not listed', de: 'An · CC · Nicht adressiert' },
  techAddrCc: { en: 'CC / list only', de: 'Nur CC / Verteiler' },
  techAddrTo: { en: 'I am in “to”', de: 'Ich stehe im „an“' },
  techAddrS3: { en: '3 · Model verdict', de: '3 · Modell-Urteil' },
  techAddrS3Sample: { en: 'addressed_to_me', de: 'addressed_to_me' },
  techAddrYes: { en: 'Yes', de: 'Ja' },
  techAddrNo: { en: 'No', de: 'Nein' },
  techAddrCreate: { en: 'Create task', de: 'Aufgabe anlegen' },
  techAddrNone: { en: 'Nothing', de: 'Nichts' },
  techAddrSuggest: { en: 'Suggest only', de: 'Nur Vorschlag' },
  techAddrCap: {
    en: 'A task only appears when you are truly meant: a salutation naming you beats the envelope, the envelope beats the model. And when the model doubts, the owl merely suggests — it never creates in silence.',
    de: 'Eine Aufgabe entsteht nur, wenn wirklich du gemeint bist: Eine Anrede mit deinem Namen schlägt den Umschlag, der Umschlag schlägt das Modell. Und wenn das Modell zweifelt, schlägt die Eule nur vor – nie legt sie etwas stillschweigend an.'
  },

  // 03 · Task sieve
  techSieveTitle: { en: 'The task sieve', de: 'Das Aufgaben-Sieb' },
  techSieveIn: { en: 'Action items from triage', de: 'Kandidaten aus der Vorsortierung' },
  techSieve1: { en: 'Auto-create is off', de: 'Automatisches Anlegen ist aus' },
  techSieve2: { en: 'Category without tasks', de: 'Kategorie ohne Aufgaben' },
  techSieve2b: { en: 'Newsletter · Promo · Alerts', de: 'Newsletter · Werbung · Infos' },
  techSieve3: { en: 'Security email', de: 'Sicherheits-E-Mail' },
  techSieve3b: { en: 'Login · 2FA · Password', de: 'Login · 2FA · Passwort' },
  techSieve4: { en: 'Not addressed to me', de: 'Nicht an mich gerichtet' },
  techSieve4b: { en: 'CC · List · Foreign name', de: 'CC · Verteiler · Fremde Anrede' },
  techSieve5: { en: 'Written by myself', de: 'Von mir selbst' },
  techSieve6: { en: 'Forward without a request', de: 'Weiterleitung ohne Bitte' },
  techSieveSuggest: { en: 'In doubt: suggest only', de: 'Im Zweifel: nur Vorschlag' },
  techSieveSuggestB: { en: 'Shown inside the email', de: 'Erscheint in der E-Mail' },
  techSieveTask: { en: 'Task', de: 'Aufgabe' },
  techSieveTaskNote: { en: 'Max 5 + “Reply” task', de: 'Max. 5 + „Antworten“' },
  techSieveCap: {
    en: 'Six sieves, in exactly this order — whatever gets caught is dropped, and in doubt the owl only suggests. Only what falls through all six becomes a task on its own.',
    de: 'Sechs Siebe in genau dieser Reihenfolge – was hängen bleibt, wird verworfen, und im Zweifel gibt es nur einen Vorschlag. Nur was durch alle sechs fällt, wird von selbst zur Aufgabe.'
  },

  // 04 · Semantic search
  techSearchTitle: { en: 'Search — text and meaning', de: 'Suche – Text und Bedeutung' },
  techSearchIn: { en: 'Your query', de: 'Deine Suche' },
  techSearchSample: { en: '“lease agreement”', de: '„mietvertrag“' },
  techSearchFts: { en: 'Full text — FTS5', de: 'Volltext – FTS5' },
  techSearchFtsNote: { en: 'BM25 ranking', de: 'BM25-Ranking' },
  techSearchVec: { en: 'Meaning — vectors', de: 'Bedeutung – Vektoren' },
  techSearchVecNote: { en: 'E5-small · On device', de: 'E5-small · Auf dem Gerät' },
  techSearchFuse: { en: 'Fusion', de: 'Fusion' },
  techSearchFuseNote: { en: 'RRF', de: 'RRF' },
  techSearchHits: { en: 'Hits', de: 'Treffer' },
  techSearchChip: { en: 'Local · 0 tokens', de: 'Lokal · 0 Tokens' },
  techSearchCap: {
    en: 'Full text and meaning search in parallel; a rank fusion blends both lists. All of it runs on your device — the embedding model lives locally, costs no tokens, and its coverage shows in the owl’s footer.',
    de: 'Volltext- und Bedeutungssuche laufen parallel, eine Rang-Fusion mischt beide Listen. Alles läuft auf deinem Gerät – das Embedding-Modell liegt lokal, kostet keine Tokens, und die Abdeckung steht unten in der Eulen-Ansicht.'
  },

  // 05 · Ask the owl
  techAskTitle: { en: 'Ask the owl', de: 'Die Eule fragen' },
  techAskQ: { en: 'Your question', de: 'Deine Frage' },
  techAskExpand: { en: 'Search terms', de: 'Suchbegriffe' },
  techAskLocal: { en: 'Local search', de: 'Lokale Suche' },
  techAskLocalNote: { en: 'Vector + full text', de: 'Vektor + Volltext' },
  techAskSources: { en: 'Sources', de: 'Quellen' },
  techAskModel: { en: 'Writing model', de: 'Schreib-Modell' },
  techAskModelNote: { en: 'Default Claude · Your pick', de: 'Standard: Claude · Wählbar' },
  techAskAnswer: { en: 'Streamed answer', de: 'Antwort im Stream' },
  techAskStore: { en: 'Stays in SQLite', de: 'Bleibt in SQLite' },
  techAskStoreNote: { en: 'Your local database', de: 'Deine lokale Datenbank' },
  techAskCap: {
    en: 'A question first searches your email locally; only the question and the found excerpts travel to the model. The answer streams in with [n] citations — the conversation itself stays in your local database.',
    de: 'Eine Frage durchsucht zuerst lokal deine E-Mails; nur die Frage und die gefundenen Ausschnitte gehen an das Modell. Die Antwort kommt als Stream mit [n]-Zitaten – das Gespräch selbst bleibt in deiner lokalen Datenbank.'
  },

  // 06 · Drafts & voice
  techVoiceTitle: { en: 'Drafts & your voice', de: 'Entwürfe & dein Stil' },
  techVoiceSent1: { en: 'Sent', de: 'Gesendete' },
  techVoiceSent2: { en: 'Emails', de: 'E-Mails' },
  techVoiceProfile: { en: 'Style profile', de: 'Stilprofil' },
  techVoiceProfileNote: { en: 'One per address', de: 'Eines pro Adresse' },
  techVoiceThread1: { en: 'Thread with', de: 'Verlauf mit' },
  techVoiceThread2: { en: 'This person', de: 'Dieser Person' },
  techVoiceFormal: { en: 'Du / Sie', de: 'Du / Sie' },
  techVoiceFormalNote1: { en: 'Deterministic', de: 'Deterministisch' },
  techVoiceFormalNote2: { en: 'Beats the profile', de: 'Schlägt das Profil' },
  techVoiceMic: { en: 'Dictation', de: 'Diktat' },
  techVoiceStt: { en: 'Transcription', de: 'Transkription' },
  techVoiceModel: { en: 'Draft model', de: 'Entwurfs-Modell' },
  techVoiceDraft: { en: 'Draft', de: 'Entwurf' },
  techVoiceDraftNote: { en: 'In your voice', de: 'In deinem Stil' },
  techVoiceSend: { en: 'You press send', de: 'Du drückst senden' },
  techVoiceSendNote: { en: 'Always by hand', de: 'Immer von Hand' },
  techVoiceCap: {
    en: 'The owl learns your voice per address from emails you sent; Du or Sie follows the actual thread with that person — deterministically, overriding the profile. And nothing ever sends itself: the last click is always yours.',
    de: 'Die Eule lernt deinen Stil pro Adresse aus deinen gesendeten E-Mails. Ob du duzt oder siezt, richtet sich nach dem tatsächlichen Verlauf mit der Person – deterministisch und vor dem Profil. Und es wird nie etwas von allein gesendet: Der letzte Klick gehört immer dir.'
  },

  // 07 · Spell checking
  techSpellTitle: { en: 'Spelling — offline, honest', de: 'Rechtschreibung – offline und ehrlich' },
  techSpellSample: { en: 'definately', de: 'Rechtschreibpürfung' },
  techSpellEngine: { en: 'Hunspell · WASM', de: 'Hunspell · WASM' },
  techSpellDictNote: { en: 'Bundled locally', de: 'Lokal im Paket' },
  techSpellSuggest: { en: 'Suggestions', de: 'Vorschläge' },
  techSpellFix: { en: 'definitely', de: 'Rechtschreibprüfung' },
  techSpellIgnoreNote: { en: 'Ignore — this session only', de: 'Ignorieren – nur diese Sitzung' },
  techSpellChip: { en: 'No cloud', de: 'Keine Cloud' },
  techSpellChipNote: { en: 'Replaces the macOS checker', de: 'Ersetzt die macOS-Prüfung' },
  techSpellCap: {
    en: 'A real Hunspell runs as WebAssembly inside the app; German and English dictionaries ship in the box. No word ever leaves your machine — the built-in macOS checker is deliberately switched off.',
    de: 'Ein echtes Hunspell läuft als WebAssembly direkt in der App, deutsche und englische Wörterbücher sind gleich mit dabei. Kein Wort verlässt deinen Rechner – die Rechtschreibprüfung von macOS ist bewusst abgeschaltet.'
  },

  // 08 · Rules
  techRulesTitle: {
    en: 'Rules — drafted once, applied forever',
    de: 'Regeln – einmal entworfen, immer angewendet'
  },
  techRulesQuote1: { en: '“Archive Hetzner invoices,', de: '„Hetzner-Rechnungen archivieren,' },
  techRulesQuote2: { en: 'make a task.”', de: 'Aufgabe anlegen.“' },
  techRulesDraft: { en: 'Drafts the rule', de: 'Entwirft die Regel' },
  techRulesJson: { en: 'Rule JSON', de: 'Regel-JSON' },
  techRulesJsonIf: {
    en: 'If: sender · Subject · Category',
    de: 'Wenn: Absender · Betreff · Kategorie'
  },
  techRulesJsonThen: {
    en: 'Then: archive · Task · Flag',
    de: 'Dann: archivieren · Aufgabe · Markieren'
  },
  techRulesLaneA: { en: 'Once — when you describe it', de: 'Einmal – wenn du sie beschreibst' },
  techRulesLaneB: {
    en: 'Every email — deterministic · 0 AI calls',
    de: 'Bei jeder E-Mail – deterministisch · 0 ki-aufrufe'
  },
  techRulesMatch: { en: 'Does it match?', de: 'Passt die Regel?' },
  techRulesMatchNote: { en: 'Plain comparisons', de: 'Reine Vergleiche' },
  techRulesAct1: { en: 'Archive', de: 'Archivieren' },
  techRulesAct2: { en: 'Task', de: 'Aufgabe' },
  techRulesAct3: { en: 'Category', de: 'Kategorie' },
  techRulesCap: {
    en: 'The model only drafts the rule JSON from your description — one single time. Applying it happens deterministically on every email, without any further AI calls.',
    de: 'Das Modell entwirft das Regel-JSON nur einmal, aus deiner Beschreibung. Angewendet wird die Regel danach bei jeder E-Mail deterministisch – ganz ohne weitere KI-Aufrufe.'
  },

  // 09 · Follow-up radar
  techRadarTitle: { en: 'The follow-up radar', de: 'Das Nachfass-Radar' },
  techRadarSent1: { en: 'Your sent', de: 'Gesendete' },
  techRadarSent2: { en: 'Email', de: 'E-Mail' },
  techRadarDays: { en: '3 days of silence', de: '3 Tage ohne Antwort' },
  techRadarDaysNote1: { en: 'Threshold adjustable', de: 'Schwelle einstellbar' },
  techRadarDaysNote2: { en: 'Window 3–21 days', de: 'Spanne 3–21 Tage' },
  techRadarCheck: { en: 'Expects a reply?', de: 'Antwort erwartet?' },
  techRadarCheckNote: { en: 'The cheap scan model', de: 'Das günstige Scan-Modell' },
  techRadarList: { en: 'Shows up in “waiting”', de: 'Erscheint unter „ausstehend“' },
  techRadarOpen: { en: 'When you open it:', de: 'Wenn du es öffnest:' },
  techRadarNudge: { en: 'Nudge draft', de: 'Stups-Entwurf' },
  techRadarVoice: { en: 'In your voice', de: 'In deinem Stil' },
  techRadarVoiceNote: { en: 'Profile + du/Sie', de: 'Profil + du/Sie' },
  techRadarSend: { en: 'You send it', de: 'Du sendest' },
  techRadarCap: {
    en: 'The radar finds your sent emails that stayed unanswered, counts the days, and asks a cheap model whether a reply is even expected. The nudge is only a draft in your voice — sending it stays your move.',
    de: 'Das Radar findet deine gesendeten E-Mails, die unbeantwortet geblieben sind, zählt die Tage und fragt ein günstiges Modell, ob überhaupt eine Antwort erwartet wird. Der Stups ist nur ein Entwurf in deinem Stil – abgeschickt wird er von dir.'
  },

  // 10 · Data storage
  techDataTitle: { en: 'Where your data lives', de: 'Wo deine Daten liegen' },
  techDataMac: { en: 'Your Mac', de: 'Dein Mac' },
  techDataDb: { en: 'noctua.sqlite', de: 'noctua.sqlite' },
  techDataDbRow1: { en: 'Emails · Tasks · Chats', de: 'E-Mails · Aufgaben · Gespräche' },
  techDataDbRow2: { en: 'Search index · Rules', de: 'Suchindex · Regeln' },
  techDataVault: { en: 'Vault', de: 'Tresor' },
  techDataVaultRow1: { en: 'safeStorage · Keychain', de: 'safeStorage · Schlüsselbund' },
  techDataVaultRow2: {
    en: 'Passwords · tokens · API key',
    de: 'Passwörter · Token · API-Schlüssel'
  },
  techDataOnboard: { en: 'Included:', de: 'Mitgeliefert:' },
  techDataChip1: { en: 'E5 embeddings', de: 'E5-Embeddings' },
  techDataChip2: { en: 'Hunspell DE+EN', de: 'Hunspell DE+EN' },
  techDataChip3: { en: 'sqlite-vec', de: 'sqlite-vec' },
  techDataNet: { en: 'Network', de: 'Netzwerk' },
  techDataNetNote: { en: 'Live list below', de: 'Live-Liste unten' },
  techDataPixels: { en: 'Tracking pixels', de: 'Tracking-Pixel' },
  techDataBlocked: { en: 'Blocked by default', de: 'Standardmäßig geblockt' },
  techDataCap: {
    en: 'Everything lives in one local SQLite file; credentials sit safeStorage-encrypted in a Keychain-backed vault. What actually talks to the outside is listed live below — it depends on your accounts, AI profiles and settings.',
    de: 'Alles liegt in einer lokalen SQLite-Datei. Zugangsdaten sind mit safeStorage verschlüsselt und liegen in einem Tresor, der auf dem Schlüsselbund beruht. Was tatsächlich nach außen kommuniziert, steht live in der Liste darunter – es hängt von deinen Konten, KI-Profilen und Einstellungen ab.'
  },
  techNetTitle: { en: 'Network connections', de: 'Netzwerkverbindungen' },
  techNetCap: {
    en: 'Computed from your accounts, AI profiles, update source and the Local only switch. Tracking pixels and remote images stay blocked unless you allow them.',
    de: 'Berechnet aus deinen Konten, KI-Profilen, der Update-Quelle und dem Schalter „Nur lokal“. Tracking-Pixel und externe Bilder bleiben blockiert, solange du sie nicht erlaubst.'
  },
  techNetLocalOnlyOn: { en: 'Local only: on', de: 'Nur lokal: an' },
  techNetLocalOnlyOff: { en: 'Local only: off', de: 'Nur lokal: aus' },
  techNetKindMail: { en: 'Email server', de: 'E-Mail-Server' },
  techNetKindCalendar: { en: 'Calendar server', de: 'Kalenderserver' },
  techNetKindKeys: { en: 'Key lookup', de: 'Schlüsselsuche' },
  techNetKindOauth: { en: 'Sign-in (OAuth)', de: 'Anmeldung (OAuth)' },
  techNetKindAi: { en: 'AI profile', de: 'KI-Profil' },
  techNetKindUpdates: { en: 'Update check', de: 'Update-Prüfung' },
  techNetKindEmbeddings: { en: 'Search model', de: 'Suchmodell' },
  techNetActive: { en: 'Active', de: 'Aktiv' },
  techNetBlocked: { en: 'Blocked (local only)', de: 'Gesperrt (nur lokal)' },
  techNetManual: { en: 'Only on request', de: 'Nur auf Anfrage' },
  techNetOnDemand: { en: 'Download on demand', de: 'Download bei Bedarf' },
  techNetCached: { en: 'Cached · No network', de: 'Im Cache · Kein Netz' },
  techNetOff: { en: 'Off', de: 'Aus' },
  techNetLocal: { en: 'Local', de: 'Lokal' },
  techNetExternal: { en: 'External', de: 'Extern' },
  techNetTaskTriage: { en: 'triage', de: 'Vorsortierung' },
  techNetTaskDraft: { en: 'drafts', de: 'Entwürfe' },
  techNetTaskStt: { en: 'dictation', de: 'Diktat' },
  techNetTaskDecision: { en: 'decisions', de: 'Entscheidungen' },

  // Decision models (Ollama System One: clef-flash, nimble, …)
  modelDecision: { en: 'Decisions', de: 'Entscheidungen' },
  modelDecisionSub: {
    en: 'optional · decision model on your own Ollama server',
    de: 'optional · Entscheidungsmodell auf deinem eigenen Ollama-Server'
  },
  decisionExplain: {
    en: 'Sorts, prioritizes, and checks emails without generating text — faster and cheaper.',
    de: 'Sortiert, priorisiert und prüft E-Mails ohne Text zu erzeugen – schneller und sparsamer.'
  },
  decisionUses: {
    en: 'Used for sorting, priority, reply tracking, event hints, the phishing warning, and rules with an AI condition. Your writing model only steps in where text is needed.',
    de: 'Genutzt für Sortierung, Priorität, Nachverfolgung, Terminhinweise, die Phishing-Warnung und Regeln mit KI-Bedingung. Dein Schreibmodell springt nur ein, wo Text gebraucht wird.'
  },
  decisionOff: { en: 'Off', de: 'Aus' },
  decisionModelHint: {
    en: 'e.g. ollama pull clef-flash (Ollama 0.35.1 or newer)',
    de: 'z. B. „ollama pull clef-flash“ (Ollama ab 0.35.1)'
  },
  decisionNoModels: {
    en: 'No decision model found on this server.',
    de: 'Auf diesem Server wurde kein Entscheidungsmodell gefunden.'
  },
  decisionLocalNote: {
    en: 'Runs only on your own server — nothing leaves your device.',
    de: 'Läuft nur auf deinem eigenen Server – nichts verlässt dein Gerät.'
  },
  decisionTest: { en: 'Test', de: 'Testen' },
  decisionTestOk: {
    en: '✓ Works · {ms} ms · invoice {invoice} · urgency {urgency}',
    de: '✓ Funktioniert · {ms} ms · Rechnung {invoice} · Dringlichkeit {urgency}'
  },
  toastDecisionModel: {
    en: 'Decisions now by {model}',
    de: 'Entscheidungen trifft jetzt {model}'
  },
  toastDecisionOff: {
    en: 'Decision model switched off',
    de: 'Entscheidungsmodell ausgeschaltet'
  },
  obAiDecisionLabel: { en: 'Decisions', de: 'Entscheidungen' },
  obAiDecisionFound: {
    en: 'Decision model found — it sorts your email faster, without generating text.',
    de: 'Entscheidungsmodell gefunden – es sortiert deine E-Mails schneller, ohne Text zu erzeugen.'
  },
  obAiDecisionTip: {
    en: 'Tip: ollama pull clef-flash for faster sorting',
    de: 'Tipp: „ollama pull clef-flash“ für schnellere Sortierung'
  },

  // Performance diagnostics (technology page)
  diagTitle: { en: 'Performance diagnostics', de: 'Leistungsdiagnose' },
  diagToggle: { en: 'Measure', de: 'Messen' },
  diagCap: {
    en: 'Measures on this Mac where time and CPU go: operations, database queries, sync, AI queue and the UI. Only names of operations and numbers are recorded, never email content. Nothing is sent: export a ZIP when you want to share it.',
    de: 'Misst auf diesem Mac, wohin Zeit und CPU gehen: Operationen, Datenbankabfragen, Sync, KI-Warteschlange und Oberfläche. Erfasst werden nur Namen von Operationen und Zahlen, nie Inhalte von E-Mails. Nichts wird gesendet: Exportiere ein ZIP, wenn du es teilen möchtest.'
  },
  diagCpu: { en: 'CPU main · all', de: 'CPU Haupt · alle' },
  diagMemory: { en: 'Memory main · all', de: 'Speicher Haupt · alle' },
  diagLoop: { en: 'Event loop p99 / max', de: 'Event-Loop p99 / max' },
  diagSql: { en: 'SQL last 5 s', de: 'SQL letzte 5 s' },
  diagOperation: { en: 'Operation', de: 'Operation' },
  diagCalls: { en: 'Calls', de: 'Aufrufe' },
  diagMax: { en: 'Max', de: 'Max' },
  diagTotal: { en: 'Total', de: 'Summe' },
  diagMedian: { en: 'Median', de: 'Median' },
  diagDuration: { en: 'Duration', de: 'Dauer' },
  diagStatements: { en: 'Queries', de: 'Abfragen' },
  diagSlowest: { en: 'Slowest events', de: 'Langsamste Ereignisse' },
  diagBenchCase: { en: 'Benchmark', de: 'Benchmark' },
  diagBenchRun: { en: 'Run benchmark', de: 'Benchmark starten' },
  diagBenchRunning: { en: 'Measuring …', de: 'Misst …' },
  diagFullScans: {
    en: '{n} of {total} queries read a whole table without an index',
    de: '{n} von {total} Abfragen lesen eine ganze Tabelle ohne Index'
  },
  diagExport: { en: 'Export diagnostics (.zip)', de: 'Diagnose exportieren (.zip)' },
  diagExporting: { en: 'Exporting …', de: 'Exportiert …' },
  diagWithBenchmark: { en: 'with benchmark', de: 'mit Benchmark' },
  diagExported: { en: 'Saved {file}.', de: '{file} gespeichert.' },
  diagExportFailed: { en: 'Export failed.', de: 'Export fehlgeschlagen.' },
  diagClear: { en: 'Delete measurements', de: 'Messwerte löschen' },
  diagCleared: { en: 'Measurements deleted.', de: 'Messwerte gelöscht.' },
  diagStored: {
    en: '{samples} samples · {n} earlier sessions on this Mac',
    de: '{samples} Messpunkte · {n} frühere Sitzungen auf diesem Mac'
  },

  // Performance budgets (same section, always on)
  diagBudgetTitle: { en: 'Performance budgets', de: 'Leistungsbudgets' },
  diagBudgetCap: {
    en: 'Always measured, without the switch above — local only, nothing is sent. Cold = app process start, warm = new window while the app keeps running. p95 means: 95 of 100 cases were at least this fast.',
    de: 'Immer gemessen, ohne den Schalter oben – nur lokal, nichts wird gesendet. Kalt = Start des Programms, warm = neues Fenster im laufenden Programm. p95 heißt: 95 von 100 Fällen waren mindestens so schnell.'
  },
  diagBudgetCold: {
    en: 'Cold start to a usable inbox',
    de: 'Kaltstart bis bedienbarer Posteingang'
  },
  diagBudgetWarm: {
    en: 'Warm start to a usable inbox',
    de: 'Warmstart bis bedienbarer Posteingang'
  },
  diagBudgetCached: {
    en: 'Cached folder / cached email',
    de: 'Ordner aus dem Cache / E-Mail aus dem Cache'
  },
  diagBudgetDelta: {
    en: 'Extra time with AI and sync running',
    de: 'Mehrzeit bei laufender KI und laufendem Sync'
  },
  diagBudgetLoop: {
    en: 'Main event loop under background load',
    de: 'Main-Event-Loop unter Hintergrundlast'
  },
  diagBudgetPass: { en: 'within budget', de: 'erfüllt' },
  diagBudgetFail: { en: 'over budget', de: 'über Budget' },
  diagBudgetInsufficient: { en: 'too few samples', de: 'zu wenig Messwerte' },
  diagBudgetThreshold: { en: 'Budget', de: 'Budget' },
  diagBudgetMeasured: { en: 'Measured', de: 'Gemessen' },
  diagBudgetSamplesShort: { en: 'n={n}', de: 'n={n}' },
  diagBudgetBaseline: { en: 'idle {ms}', de: 'Leerlauf {ms}' },
  diagBudgetBreakdown: {
    en: 'Slowest phases and operations',
    de: 'Langsamste Phasen und Operationen'
  },
  diagBudgetBreakdownEmpty: {
    en: 'No measurements yet — the numbers appear with the next startup or the next click.',
    de: 'Noch keine Messwerte – die Zahlen erscheinen mit dem nächsten Start oder dem nächsten Klick.'
  },
  diagBudgetLaunchCold: { en: 'Cold launch', de: 'Kalter Start' },
  diagBudgetLaunchWarm: { en: 'Warm launch', de: 'Warmer Start' },
  diagBudgetCurrent: {
    en: 'This launch: {class}, {launches} launches recorded',
    de: 'Dieser Start: {class}, {launches} Starts erfasst'
  },
  diagBudgetNoLaunch: {
    en: 'No launch recorded yet.',
    de: 'Noch kein Start erfasst.'
  },
  diagBudgetActivity: {
    en: '{idle} cached clicks while idle · {active} under AI/sync load · {windows} loop windows',
    de: '{idle} Klicks im Leerlauf · {active} unter KI-/Sync-Last · {windows} Loop-Fenster'
  },
  diagPoolMainDbOpen: { en: 'Open database', de: 'Datenbank öffnen' },
  diagPoolMainDbMigrate: { en: 'Database migration', de: 'Datenbank-Migration' },
  diagPoolMainServicesInit: { en: 'Start services', de: 'Dienste starten' },
  diagPoolMainWindowCreateToReadyToShow: {
    en: 'Window until ready',
    de: 'Fenster bis bereit'
  },
  diagPoolMainDidFinishLoad: { en: 'Page loaded', de: 'Seite geladen' },
  diagPoolFolderNavCached: { en: 'Folder switch (cache)', de: 'Ordnerwechsel (Cache)' },
  diagPoolFolderNavUncached: { en: 'Folder switch (server)', de: 'Ordnerwechsel (Server)' },
  diagPoolThreadOpenCached: { en: 'Open email (cache)', de: 'E-Mail öffnen (Cache)' },
  diagPoolThreadOpenUncached: { en: 'Open email (server)', de: 'E-Mail öffnen (Server)' },
  diagPoolLoopWindowP99: {
    en: 'Event loop window (p99)',
    de: 'Event-Loop-Fenster (p99)'
  }
} as const
