export const OWL_STRINGS = {
  // ── Owl view (search + ask in one input field) ──
  chatEmptyTitle: { en: 'Ask your inbox.', de: 'Frag deine E-Mails.' },
  chatSuggestion1: {
    en: 'Which invoices did I receive this month?',
    de: 'Welche Rechnungen habe ich diesen Monat bekommen?'
  },
  chatSuggestion2: {
    en: 'What was the latest security alert?',
    de: 'Was war die letzte Sicherheitswarnung?'
  },
  chatSuggestion3: {
    en: 'Summarize my unread email',
    de: 'Fasse meine ungelesenen E-Mails zusammen'
  },
  chatError: { en: 'Error: {msg}', de: 'Fehler: {msg}' },
  owlConvHead: { en: 'Conversations', de: 'Gespräche' },
  owlNewChat: { en: 'New', de: 'Neu' },
  owlNewChatHint: { en: 'New question (n)', de: 'Neue Frage (n)' },
  owlConvSub: { en: "↳ = THE OWL'S ANSWER", de: '↳ = Antwort der Eule' },
  owlConvEmpty: { en: 'Nothing asked yet.', de: 'Noch nichts gefragt.' },
  owlConvEmptySub: {
    en: 'The owl remembers every answer',
    de: 'Die Eule merkt sich jede Antwort'
  },
  owlKeyOpen: { en: 'open', de: 'öffnen' },
  owlKeyNew: { en: 'new question', de: 'neue Frage' },
  owlDeleteConv: { en: 'Delete conversation', de: 'Gespräch löschen' },
  owlInputPh: {
    en: 'Search your email — ↵ asks the owl…',
    de: 'E-Mails durchsuchen – ↵ fragt die Eule…'
  },
  owlFollowUpPh: { en: 'Ask a follow-up…', de: 'Stell eine Folgefrage…' },
  owlEscClear: { en: 'Esc clear', de: 'Esc leeren' },
  owlAskLabel: { en: 'Ask the owl:', de: 'Frag die Eule:' },
  owlAskNote: {
    en: 'Synthesized answer · Cites the hits below',
    de: 'Antwort mit Quellen aus den treffern unten'
  },
  owlAskDisabled: {
    en: 'the owl sleeps — add a key in Settings → AI',
    de: 'Die Eule schläft – hinterlege einen Schlüssel unter Einstellungen → KI'
  },
  owlAskLocalOnly: {
    en: 'the owl sleeps — Local only is on, pick a local writing model in Settings → AI',
    de: 'Die Eule schläft – „Nur lokal“ ist aktiv, wähle ein lokales Schreibmodell unter Einstellungen → KI'
  },
  owlAskNoModel: {
    en: 'the owl sleeps — pick a writing model in Settings → AI',
    de: 'Die Eule schläft – wähle ein Schreibmodell unter Einstellungen → KI'
  },
  owlHitsLabel: { en: 'Email · Best matches', de: 'E-Mails · Beste Treffer' },
  owlHitsNote: {
    en: 'Live from your index, no tokens spent',
    de: 'Live aus deinem index · Keine tokens verbraucht'
  },
  owlHitOpen: { en: '↵ Open', de: '↵ Öffnen' },
  owlEmptySub: {
    en: 'The owl answers from your email — with sources',
    de: 'Die Eule antwortet aus deinen E-Mails – mit Quellen'
  },
  owlYouAsked: { en: 'You asked · {time}', de: 'Deine Frage · {time}' },
  owlAnsweredFrom: { en: 'answered from {n} threads', de: 'beantwortet aus {n} Unterhaltungen' },
  owlAnsweredFromOne: { en: 'answered from one thread', de: 'beantwortet aus einer Unterhaltung' },
  owlAnsweredFromSources: { en: 'answered from {n} sources', de: 'beantwortet aus {n} Quellen' },
  owlAnsweredFromOneSource: { en: 'answered from one source', de: 'beantwortet aus einer Quelle' },
  owlSourcesAlsoChecked: {
    en: '+ {n} more threads checked, not cited in the answer',
    de: '+ {n} weitere Unterhaltungen geprüft, in der Antwort nicht zitiert'
  },
  owlAnswering: { en: 'reading your email…', de: 'liest deine E-Mails…' },
  owlSources: { en: 'Sources', de: 'Quellen' },
  owlSourceOpen: { en: 'Open →', de: 'Öffnen →' },
  owlYou: { en: 'You · {time}', de: 'Du · {time}' },
  owlFooterHits: { en: 'Hits', de: 'Treffer' },
  owlFooterOpen: {
    en: 'Open selected · Ask when none',
    de: 'Öffnet die auswahl · Ohne auswahl fragt die Eule'
  },
  owlIndexStatus: {
    en: 'The owl indexes {n} emails · {coverage}% embedded · Local',
    de: 'Die Eule indexiert {n} E-Mails · {coverage}% semantisch · Lokal'
  },

  // ── Palette (commands only — mail search lives with the owl) ──
  palPlaceholder: { en: 'Type a command…', de: 'Befehl eingeben…' },
  palAria: { en: 'Command palette', de: 'Befehlspalette' },
  palCommandMode: { en: 'Commands only', de: 'Nur Befehle' },
  palCommandSection: { en: 'Commands', de: 'Befehle' },
  palFooterOwl: { en: 'Email search: / — with the owl', de: 'E-Mail-Suche: / – bei der Eule' },
  palSearchError: {
    en: 'Local search is unavailable right now. Please try again.',
    de: 'Die lokale Suche ist gerade nicht verfügbar. Bitte versuche es erneut.'
  },
  palNoCommands: { en: 'No matching command.', de: 'Kein passender Befehl.' },
  palNoMail: {
    en: 'No reliable match in the local index.',
    de: 'Kein belastbarer Treffer im lokalen Index.'
  },
  palNoSubject: { en: '(no subject)', de: '(ohne Betreff)' },
  palUnknownSender: { en: 'Unknown sender', de: 'Unbekannter Absender' },
  palMailboxInbox: { en: 'Inbox', de: 'Posteingang' },
  palMailboxSent: { en: 'Sent', de: 'Gesendet' },
  palMailboxArchive: { en: 'Archive', de: 'Archiv' },
  palMailboxOther: { en: 'Other folder', de: 'Anderer Ordner' },
  palHitClear: { en: 'Clear match', de: 'Klarer Treffer' },
  palHitPossible: { en: 'Possible', de: 'Möglich' },
  palIndexLocal: { en: 'Local email search', de: 'Lokale E-Mail-Suche' },
  helpSearch: { en: 'search & ask the owl', de: 'suchen & die Eule fragen' },
  palChoose: { en: '↑↓ Choose', de: '↑↓ Wählen' },
  palRun: { en: '↵ Run', de: '↵ Ausführen' },
  cmdReviewNudge: { en: 'Review nudge for {name}', de: 'Stups an {name} prüfen' },
  cmdDictate: { en: 'Dictate a reply to {name}', de: 'Antwort an {name} diktieren' },
  cmdHeroMove: { en: 'the hero move', de: 'der Königsweg' },
  cmdSummarize: { en: 'Summarize thread', de: 'Unterhaltung zusammenfassen' },
  cmdOwlsGist: { en: 'the owl’s gist', de: 'die Eule fasst zusammen' },
  cmdAcceptTask: { en: 'Accept found task', de: 'Gefundene Aufgabe übernehmen' },
  cmdGoInbox: { en: 'Go to Inbox', de: 'Zum Posteingang' },
  cmdGoWaiting: { en: 'Go to Waiting', de: 'Zu „Ausstehend“' },
  cmdGoTasks: { en: 'Go to Tasks', de: 'Zu „Aufgaben“' },
  cmdOpen: { en: '{n} open', de: '{n} offen' },
  cmdYourStyle: { en: 'Your style', de: 'Dein Stil' },
  cmdOnePerAddress: { en: 'one per address', de: 'einer pro Adresse' },
  cmdFilterAll: { en: 'Filter: all accounts', de: 'Filter: alle Konten' },
  cmdFilterOnly: { en: 'Filter: {name} only', de: 'Filter: nur {name}' },
  cmdOpenSettings: { en: 'Open Settings', de: 'Einstellungen öffnen' },
  cmdSettingsNote: { en: 'accounts · key · models', de: 'Konten · Schlüssel · Modelle' },
  cmdRefresh: { en: 'Check for new email', de: 'Nach neuen E-Mails suchen' },
  cmdRefreshNote: { en: 'all accounts · incl. spam', de: 'alle Konten · inkl. Spam' },
  refreshTitle: { en: 'Check for new email now', de: 'Jetzt nach neuen E-Mails suchen' },
  toastRefreshing: { en: 'Checking all accounts…', de: 'Alle Konten werden abgeglichen…' },
  cmdAddAddress: { en: 'Add an email address', de: 'E-Mail-Adresse hinzufügen' },
  cmdProviders: { en: 'Google · Microsoft · IMAP', de: 'Google · Microsoft · IMAP' },
  cmdChooseModels: { en: 'Choose models', de: 'Modelle wählen' },
  cmdShortcuts: { en: 'Show keyboard shortcuts', de: 'Tastenkürzel anzeigen' },
  cmdReplayOnboarding: { en: 'Replay onboarding', de: 'Einführung wiederholen' },
  cmdCompose: { en: 'New email', de: 'Neue E-Mail' },
  cmdOwlSearch: { en: 'Search & ask the owl', de: 'Suchen & die Eule fragen' },
  cmdOwlSearchNote: { en: 'email search lives here now', de: 'die E-Mail-Suche ist jetzt hier' },
  cmdLanguage: { en: 'Sprache: Deutsch', de: 'Language: English' },

  // ── Help ──
  helpTitle: { en: 'Keyboard', de: 'Tastatur' },
  helpSub: {
    en: 'Everything works without the mouse · Esc to close',
    de: 'Alles geht ohne maus · Esc zum schließen'
  },
  helpMove: { en: 'move through the list', de: 'in der Liste navigieren' },
  helpDictate: { en: 'dictate a reply', de: 'Antwort diktieren' },
  helpFile: { en: 'archive', de: 'archivieren' },
  helpEnter: { en: 'finish dictation / run command', de: 'Diktat beenden / Befehl ausführen' },
  helpSend: { en: 'send draft / nudge', de: 'Entwurf bzw. Stups senden' },
  helpReply: { en: 'reply by typing (list)', de: 'Antwort schreiben (Liste)' },
  helpReplyAll: { en: 'reply to all (list)', de: 'allen antworten (Liste)' },
  helpReplyScopeToggle: {
    en: 'switch reply scope (in the editor)',
    de: 'Empfänger der Antwort umschalten (im Editor)'
  },
  helpRedraft: { en: 'redraft — another take', de: 'neu entwerfen – andere Fassung' },
  helpIdeaToMail: { en: 'idea → email (in the composer)', de: 'Idee → E-Mail (beim Schreiben)' },
  sigImgReadError: { en: 'Could not read the image', de: 'Das Bild konnte nicht gelesen werden' },
  sigGreetingFallback: { en: 'Best regards', de: 'Viele Grüße' },
  helpTask: { en: 'accept / dismiss a found task', de: 'gefundene Aufgabe übernehmen / verwerfen' },
  helpOverride: {
    en: 'set category — overrides the owl',
    de: 'Kategorie festlegen – überstimmt die Eule'
  },
  helpSummarize: { en: 'summarize thread', de: 'Unterhaltung zusammenfassen' },
  helpUndo: { en: 'undo the last archive', de: 'letztes Archivieren rückgängig machen' },
  helpUndoSend: {
    en: 'undo send (while the countdown runs)',
    de: 'Senden rückgängig (solange der Countdown läuft)'
  },
  helpGroupRead: { en: 'Read', de: 'Lesen' },
  helpGroupWrite: { en: 'Write', de: 'Schreiben' },
  helpGroupOrganize: { en: 'Organize', de: 'Ordnen' },
  helpGroupNavigate: { en: 'Navigate', de: 'Navigieren' },
  helpGroupCalendar: { en: 'Calendar', de: 'Kalender' },
  helpNeedsYou: {
    en: 'show only email that needs you',
    de: 'nur E-Mails zeigen, die dich brauchen'
  },
  helpNewMail: { en: 'new email', de: 'neue E-Mail' },
  helpRevealCcBcc: { en: 'add CC / BCC (new email)', de: 'CC / BCC hinzufügen (neue E-Mail)' },
  helpLeaveEditor: {
    en: 'leave the editor · again closes an empty reply',
    de: 'Editor verlassen · erneut schließt eine leere Antwort'
  },
  helpWaitingDrop: { en: 'waiting: stop waiting', de: 'Ausstehend: nicht mehr warten' },
  helpTaskToggle: { en: 'tasks: mark done / open', de: 'Aufgaben: erledigt / offen' },
  helpTaskOpenSource: { en: 'tasks: open the source email', de: 'Aufgaben: Quell-E-Mail öffnen' },
  helpOwlNew: { en: 'owl: new conversation', de: 'Eule: neues Gespräch' },
  helpShowHelp: { en: 'show this help', de: 'diese Hilfe zeigen' },
  helpSingleKeysOff: {
    en: 'Single-key shortcuts are off — turn them on in Settings › Appearance.',
    de: 'Einzeltasten-Kürzel sind aus – einschalten unter Einstellungen › Darstellung.'
  },
  composeRevealCcHint: { en: 'Add CC (⌘⇧C)', de: 'CC hinzufügen (⌘⇧C)' },
  composeRevealBccHint: { en: 'Add BCC (⌘⇧B)', de: 'BCC hinzufügen (⌘⇧B)' },
  keyboardHead: { en: 'Keyboard', de: 'Tastatur' },
  singleKeysLabel: { en: 'Single-key shortcuts', de: 'Einzeltasten-Kürzel' },
  singleKeysHint: {
    en: 'r, a, e, j/k and other keys without ⌘ run commands outside text fields. Turn off if you use speech input or press keys by accident; ⌘ shortcuts, Esc and the arrow keys keep working.',
    de: 'r, a, e, j/k und andere Tasten ohne ⌘ lösen außerhalb von Textfeldern Befehle aus. Schalte sie aus, wenn du Spracheingabe nutzt oder versehentlich Tasten drückst; ⌘-Kürzel, Esc und die Pfeiltasten funktionieren weiter.'
  },
  helpFilter: { en: 'filter by account · 0 shows all', de: 'nach Konto filtern · 0 zeigt alle' },
  helpPalette: { en: 'commands', de: 'Befehle' },
  helpViews: {
    en: 'go straight to inbox · waiting · tasks · calendar',
    de: 'direkt zu Posteingang · Ausstehend · Aufgaben · Kalender'
  },
  helpSettings: {
    en: 'settings — accounts · key · models',
    de: 'Einstellungen – Konten · Schlüssel · Modelle'
  },
  helpSignoff: {
    en: 'The owl works while you sleep.',
    de: 'Die Eule arbeitet, während du schläfst.'
  },

  // ── Toasts ──
  toastFiled: { en: 'Archived.', de: 'Archiviert.' },
  toastNothingUndo: { en: 'Nothing to undo', de: 'Nichts rückgängig zu machen' },
  toastBackInbox: { en: 'Back in the inbox', de: 'Zurück im Posteingang' },
  toastTaskAdded: { en: 'Task added — {label}', de: 'Aufgabe übernommen – {label}' },
  toastTaskUpdateFailed: {
    en: 'Task could not be updated',
    de: 'Die Aufgabe konnte nicht aktualisiert werden'
  },
  toastTaskDismissed: {
    en: 'Dismissed — the owl won’t mention it again',
    de: 'Verworfen – die Eule erwähnt es nicht wieder'
  },
  toastNudgeSent: {
    en: 'Nudge sent to {name} — in your voice, gently',
    de: 'Stups an {name} gesendet – freundlich und in deinem Stil'
  },
  toastStopWaiting: { en: 'Stopped waiting on {name}', de: 'Du wartest nicht mehr auf {name}' },
  toastOwlGist: { en: 'The owl: {gist}', de: 'Die Eule: {gist}' },
  toastNoQuestion: {
    en: 'Nothing to answer here — the owl found no question for you.',
    de: 'Hier gibt es nichts zu beantworten – die Eule hat keine Frage an dich gefunden.'
  },
  toastVoiceRefreshed: {
    en: 'Voice refreshed — the owl reread your sent emails',
    de: 'Stil aktualisiert – die Eule hat deine gesendeten E-Mails neu gelesen'
  },
  toastKeySaved: {
    en: '✓ Key saved locally — the owl wakes up',
    de: '✓ Schlüssel lokal gespeichert – die Eule wacht auf'
  },
  toastKeyInvalid: {
    en: 'That doesn’t look like an OpenRouter key (sk-or-…)',
    de: 'Das sieht nicht nach einem OpenRouter-Schlüssel aus (sk-or-…)'
  },
  toastScanModel: { en: 'Scanning now runs on {model}', de: 'Scannen läuft jetzt mit {model}' },
  toastScanApple: {
    en: 'Scanning now runs on-device (Apple Intelligence)',
    de: 'Scannen läuft jetzt auf dem Gerät (Apple Intelligence)'
  },
  fmProviderCloud: { en: 'OpenRouter (cloud)', de: 'OpenRouter (Cloud)' },
  fmProviderApple: {
    en: 'Apple Intelligence — on this Mac',
    de: 'Apple Intelligence – auf diesem Mac'
  },
  fmProviderAppleSub: {
    en: 'triage runs on-device, email text never leaves this machine — tasks only for clear personal requests',
    de: 'Die Vorsortierung läuft auf dem Gerät, der Text der E-Mails verlässt den Rechner nicht – Aufgaben nur bei klarer persönlicher Bitte'
  },
  fmStateAvailable: { en: 'available', de: 'verfügbar' },
  fmStateOff: {
    en: 'Apple Intelligence is turned off in System Settings',
    de: 'Apple Intelligence ist in den Systemeinstellungen ausgeschaltet'
  },
  fmStateNotReady: {
    en: 'model is still downloading — try again later',
    de: 'Das Modell wird noch geladen – versuche es später erneut'
  },
  fmStateUnsupported: {
    en: 'needs macOS 26 on Apple Silicon',
    de: 'benötigt macOS 26 auf einem Mac mit Apple Silicon'
  },
  fmStateHelperMissing: {
    en: 'helper not built — run: pnpm run build:fm',
    de: 'Hilfsprogramm nicht gebaut – führe pnpm run build:fm aus'
  },
  fmStateError: { en: 'check failed', de: 'Prüfung fehlgeschlagen' },
  fmCloudDimmed: {
    en: 'cloud model unused while Apple Intelligence handles scanning',
    de: 'Cloud-Modell pausiert, solange Apple Intelligence scannt'
  },
  toastWriteModel: { en: 'Drafts now written by {model}', de: 'Entwürfe schreibt jetzt {model}' },
  toastConnected: {
    en: '✓ {addr} connected — the owl starts learning that style',
    de: '✓ {addr} verbunden – die Eule lernt jetzt diesen Stil'
  },
  toastDisconnected: { en: '{addr} disconnected', de: '{addr} getrennt' },
  toastImapFields: {
    en: 'Enter an address, host and app password',
    de: 'Es fehlen Adresse, Host oder App-Passwort'
  },
  toastConnectOne: { en: 'Connect at least one address', de: 'Verbinde mindestens eine Adresse' },
  toastWelcome: {
    en: 'Welcome. Press ? for the keys — or just start with j and k.',
    de: 'Willkommen. Drück ? für die Tastenkürzel – oder starte einfach mit j und k.'
  },
  toastLangSwitched: { en: 'Language: English', de: 'Sprache: Deutsch' }
} as const
