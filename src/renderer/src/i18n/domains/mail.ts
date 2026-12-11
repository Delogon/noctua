export const MAIL_STRINGS = {
  // ── General ──
  cancel: { en: 'Cancel', de: 'Abbrechen' },
  noSubject: { en: '(No subject)', de: '(Kein Betreff)' },

  // ── The one toast bar (Design 1c) ──
  toastUndo: { en: 'Undo', de: 'Rückgängig' },
  appLockToggle: { en: 'Lock with Touch ID', de: 'Mit Touch ID sperren' },
  appLockNote: {
    en: 'at start, when your Mac locks or sleeps, and after a while without use',
    de: 'beim Start, wenn dein Mac sperrt oder schläft, und nach einer Weile ohne Nutzung'
  },
  appLockTogglePassword: { en: 'Lock with a password', de: 'Mit Passwort sperren' },
  appLockPasswordWhy: {
    en: 'Choose an unlock password (at least 6 characters). It opens Noctua when Touch ID is not available, for example with the lid closed.',
    de: 'Wähle ein Entsperr-Passwort (mindestens 6 Zeichen). Es öffnet Noctua, wenn Touch ID nicht verfügbar ist, etwa bei zugeklapptem MacBook.'
  },
  appLockPasswordWhyNoTouch: {
    en: 'This Mac has no Touch ID right now, so Noctua unlocks with a password (at least 6 characters).',
    de: 'An diesem Mac gibt es gerade kein Touch ID, deshalb entsperrt Noctua mit einem Passwort (mindestens 6 Zeichen).'
  },
  appLockPasswordNew: { en: 'Unlock password', de: 'Entsperr-Passwort' },
  appLockPasswordRepeat: { en: 'Repeat password', de: 'Passwort wiederholen' },
  appLockPasswordShort: {
    en: 'The password needs at least 6 characters.',
    de: 'Das Passwort braucht mindestens 6 Zeichen.'
  },
  appLockPasswordMismatch: {
    en: 'The two passwords differ.',
    de: 'Die beiden Passwörter unterscheiden sich.'
  },
  appLockTurnOn: { en: 'Turn on', de: 'Einschalten' },
  appLockPasswordSave: { en: 'Save password', de: 'Passwort speichern' },
  appLockPasswordChange: { en: 'Change password', de: 'Passwort ändern' },
  appLockPasswordSet: { en: 'Set password', de: 'Passwort festlegen' },
  appLockScreenNotePassword: {
    en: 'Your email stays hidden until you unlock.',
    de: 'Deine E-Mails bleiben verborgen, bis du entsperrst.'
  },
  appLockOrPassword: {
    en: 'or with your unlock password',
    de: 'oder mit deinem Entsperr-Passwort'
  },
  appLockPassword: { en: 'Unlock password', de: 'Entsperr-Passwort' },
  appLockOpen: { en: 'Unlock', de: 'Entsperren' },
  appLockWrongPassword: {
    en: 'Wrong password. Try again.',
    de: 'Falsches Passwort. Noch einmal versuchen.'
  },
  appLockWait: {
    en: 'Too many wrong passwords. Try again in {n} s.',
    de: 'Zu viele falsche Passwörter. Neuer Versuch in {n} s.'
  },
  appLockAfter: { en: 'Also lock after', de: 'Zusätzlich sperren nach' },
  appLockMinutes: { en: '{n} min', de: '{n} Min.' },
  appLockOnlyAway: { en: 'never (only when away)', de: 'nie (nur wenn weg)' },
  appLockTitle: { en: 'Noctua is locked', de: 'Noctua ist gesperrt' },
  appLockScreenNote: {
    en: 'Your email stays hidden until you unlock with Touch ID.',
    de: 'Deine E-Mails bleiben verborgen, bis du mit Touch ID entsperrst.'
  },
  appLockUnlock: { en: 'Unlock with Touch ID', de: 'Mit Touch ID entsperren' },
  appLockFailed: { en: 'Not unlocked. Try again.', de: 'Nicht entsperrt. Noch einmal versuchen.' },
  appLockNoTouchId: {
    en: 'Touch ID isn’t available right now. Use your unlock password.',
    de: 'Touch ID ist gerade nicht verfügbar. Nutze dein Entsperr-Passwort.'
  },
  toastSendNow: { en: 'Send now', de: 'Jetzt senden' },
  toastDismiss: { en: 'Dismiss', de: 'Schließen' },
  toastSendingIn: { en: 'Sending as {addr} in {n}s', de: 'Wird in {n} s als {addr} gesendet' },
  toastSending: { en: 'Sending…', de: 'Wird gesendet…' },
  toastSentAs: { en: 'Sent as {addr}', de: 'Gesendet als {addr}' },
  toastSendFailed: {
    en: 'Send failed — your draft is safe.',
    de: 'Senden fehlgeschlagen – dein Entwurf ist gesichert.'
  },
  toastSendUnknown: {
    en: 'Sending was interrupted — it may still have gone through. Check your Sent folder.',
    de: 'Senden unterbrochen – die E-Mail wurde möglicherweise trotzdem gesendet. Sieh im Ordner „Gesendet“ nach.'
  },
  toastOpenDraft: { en: 'Open draft', de: 'Entwurf öffnen' },

  // ── Op queue: non-executable actions (dead letter) ──
  opsDeadAttempts: {
    en: '{n} action(s) could not be synced to the server and were dropped.',
    de: '{n} Aktion(en) konnten nicht mit dem Server abgeglichen werden und wurden verworfen.'
  },
  opsDeadUidvalidity: {
    en: '{n} action(s) were dropped because the server folder was reset.',
    de: '{n} Aktion(en) wurden verworfen, weil der Ordner auf dem Server zurückgesetzt wurde.'
  },
  opsDeadNoTarget: {
    en: '{n} action(s) failed: the Archive/Trash folder was not found on the server.',
    de: '{n} Aktion(en) fehlgeschlagen: Archiv- oder Papierkorb-Ordner auf dem Server nicht gefunden.'
  },
  opsDeadFolderGone: {
    en: '{n} action(s) were dropped because the folder no longer exists.',
    de: '{n} Aktion(en) wurden verworfen, weil der Ordner nicht mehr existiert.'
  },

  // ── Update notice ──
  updateAvailable: { en: 'Version {v} is available', de: 'Version {v} ist verfügbar' },
  updateDownload: { en: 'Download', de: 'Herunterladen' },

  // ── Category override (key l, Design 3d) ──
  overrideTitle: { en: 'Set category', de: 'Kategorie festlegen' },
  overrideReset: { en: 'Let the owl decide again', de: 'Die Eule wieder entscheiden lassen' },
  overrideFooterSet: { en: '1–7 / 0 set', de: '1–7 / 0 wählen' },
  overrideFooterClose: { en: 'Esc close', de: 'Esc schließen' },
  catPersonal: { en: 'Personal', de: 'Persönlich' },
  catWork: { en: 'Work', de: 'Arbeit' },
  catNewsletter: { en: 'Newsletter', de: 'Newsletter' },
  catPromotions: { en: 'Promotions', de: 'Werbung' },
  catNotifications: { en: 'Notification', de: 'Benachrichtigung' },
  catTransactional: { en: 'Transaction', de: 'Belege' },
  catOther: { en: 'Other', de: 'Sonstiges' },

  // ── Remote images (tracking protection) ──
  remoteImagesBlockedOne: {
    en: '1 remote image blocked (tracking protection)',
    de: '1 externes Bild blockiert (Tracking-Schutz)'
  },
  remoteImagesBlocked: {
    en: '{n} remote images blocked (tracking protection)',
    de: '{n} externe Bilder blockiert (Tracking-Schutz)'
  },
  remoteImagesShow: { en: 'Show', de: 'Anzeigen' },
  remoteImagesAllowSender: { en: 'Always for {addr}', de: 'Immer von {addr}' },
  linkMismatchWarn: {
    en: 'Link text says {shown}, but it leads to {actual}',
    de: 'Der Linktext zeigt {shown}, der Link führt aber zu {actual}'
  },
  linkMismatchOpen: { en: 'Open anyway', de: 'Trotzdem öffnen' },
  linkRiskPunycode: {
    en: 'This link leads to {host}, a look-alike domain with special characters',
    de: 'Dieser Link führt zu {host}, einer Domain mit Sonderzeichen, die eine andere imitieren kann'
  },
  linkRiskIp: {
    en: 'This link leads to the bare address {host} instead of a domain',
    de: 'Dieser Link führt zur nackten Adresse {host} statt zu einer Domain'
  },
  linkRiskCredentials: {
    en: 'This link hides its real destination: it leads to {host}',
    de: 'Dieser Link verschleiert sein Ziel: Er führt zu {host}'
  },

  // ── Masthead ──
  navCompose: { en: 'New email', de: 'Neue E-Mail' },
  navInbox: { en: 'Inbox', de: 'Posteingang' },
  navWaiting: { en: 'Waiting', de: 'Ausstehend' },
  navTasks: { en: 'Tasks', de: 'Aufgaben' },
  navSettings: { en: 'Settings', de: 'Einstellungen' },

  // ── Key strip / g hint ──
  keyMove: { en: 'move', de: 'navigieren' },
  keyFile: { en: 'archive', de: 'archivieren' },
  keyDictate: { en: 'dictate', de: 'diktieren' },
  keyKeys: { en: 'keys', de: 'Kürzel' },

  // ── Inbox list ──
  mailboxFilterLabel: { en: 'Account', de: 'Konto' },
  mailboxFilterAll: { en: 'All accounts', de: 'Alle Konten' },
  mailboxFilterLoading: { en: 'Loading…', de: 'Lädt…' },
  mailboxFilterNone: { en: 'No account', de: 'Kein Konto' },
  mailboxFilterCount: { en: '{n} connected', de: '{n} verbunden' },
  mailboxFilterAria: {
    en: 'Filter email by account. Selected: {name}',
    de: 'E-Mails nach Konto filtern. Ausgewählt: {name}'
  },
  mailboxTabsAria: { en: 'Folder', de: 'Ordner' },
  chipTask: { en: 'Task', de: 'Aufgabe' },
  chipDraftReady: { en: 'Draft ready', de: 'Entwurf bereit' },
  prioAria5: { en: 'priority 5 of 5 — rings', de: 'Priorität 5 von 5 – mit Signalton' },
  prioAria4: { en: 'priority 4 of 5 — notifies', de: 'Priorität 4 von 5 – mit Benachrichtigung' },
  helpPrio5: { en: 'urgent — priority 5, it rings', de: 'dringend – Priorität 5, mit Signalton' },
  helpPrio4: {
    en: 'high — priority 4, it notifies',
    de: 'wichtig – Priorität 4, mit Benachrichtigung'
  },
  triageHead: { en: 'Triage', de: 'Einschätzung' },
  triagePriority: { en: 'Priority {n} of 5', de: 'Priorität {n} von 5' },
  triageNeedsReply: { en: 'Needs a reply', de: 'Antwort nötig' },
  prioNote: {
    en: 'priority 4+ raises a desktop notification · 5 rings — set in Settings → AI',
    de: 'Ab Priorität 4 gibt es eine Desktop-Benachrichtigung, bei 5 zusätzlich einen Signalton – einstellbar unter Einstellungen → KI'
  },
  needsYou: { en: 'Needs you', de: 'Braucht dich' },
  needsYouAll: { en: 'All', de: 'Alle' },
  filterClearAll: { en: 'Reset', de: 'Zurücksetzen' },
  filterChipRemove: { en: 'remove filter: {name}', de: 'Filter entfernen: {name}' },
  filterSectPriority: { en: 'Priority', de: 'Priorität' },
  filterShowAll: { en: 'Show all', de: 'Alle anzeigen' },
  filterZero: { en: 'Nothing matches your filters.', de: 'Nichts passt zu deinen Filtern.' },
  filterZeroSub: { en: 'Loosen a filter, see more', de: 'Filter lockern, mehr sehen' },
  needsYouRankNote: { en: '— priority 4+', de: '– Priorität 4+' },
  needsYouFilterLabel: { en: 'Filter', de: 'Filter' },
  keyNeedsYou: { en: 'needs you', de: 'braucht dich' },
  needsYouZero: { en: 'Nothing needs you right now.', de: 'Nichts braucht dich gerade.' },
  needsYouZeroSub: { en: 'Rare. Enjoy it.', de: 'Selten. Genieß es.' },
  inboxZero: { en: 'Inbox zero.', de: 'Posteingang leer.' },
  inboxZeroSub: {
    en: 'The owl approves · Z to undo',
    de: 'Die Eule ist zufrieden · Z macht rückgängig'
  },

  // ── Waiting ──
  waitingHead: { en: 'Waiting on a reply', de: 'Wartet auf Antwort' },
  waitingSub: { en: 'The owl counts the days', de: 'Die Eule zählt die Tage' },
  daysSilent: { en: '{d}d silent', de: 'seit {d} T.' },
  today: { en: 'today', de: 'heute' },
  nudgedToday: { en: '✓ Nudged today', de: '✓ Heute gestupst' },
  waitingEmpty: { en: 'Nobody owes you a reply.', de: 'Niemand schuldet dir eine Antwort.' },
  waitingEmptySub: { en: 'Rare. Enjoy it.', de: 'Selten. Genieß es.' },
  youArrow: { en: 'You →', de: 'Du →' },
  sentDaysAgo: { en: 'Sent {d} days ago', de: 'Gesendet vor {d} Tagen' },
  sentToday: { en: 'Sent today', de: 'Heute gesendet' },
  silence: { en: 'Silence', de: 'Funkstille' },
  silenceLine: {
    en: '{d} days without an answer. The owl suggests a gentle nudge.',
    de: '{d} Tage ohne Antwort. Die Eule schlägt einen freundlichen Stups vor.'
  },
  silenceToday: {
    en: 'Sent today — the owl starts counting tonight.',
    de: 'Heute gesendet – die Eule beginnt heute Nacht zu zählen.'
  },
  nudgeLabel: { en: 'Nudge, drafted in your voice', de: 'Stups – in deinem Stil entworfen' },
  nudgeSub: { en: '— polite, no pressure', de: '– höflich, ohne Druck' },
  sendNudge: { en: 'Send nudge', de: 'Stups senden' },
  stopWaiting: { en: 'Stop waiting', de: 'Nicht mehr warten' },
  nudgedNote: {
    en: 'The owl will tell you the moment they answer.',
    de: 'Die Eule sagt dir sofort Bescheid, wenn die Antwort kommt.'
  },
  composerNudgePlaceholder: {
    en: 'The owl drafts your nudge — edit, dictate, or rewrite it…',
    de: 'Die Eule entwirft deinen Stups – du kannst ihn bearbeiten, diktieren oder umformulieren…'
  },
  originalSentMail: { en: 'Your original email', de: 'Deine ursprüngliche E-Mail' },
  originalMailLoading: {
    en: 'Loading the original email…',
    de: 'Ursprüngliche E-Mail wird geladen…'
  },
  originalMailUnavailable: {
    en: 'The original email is no longer available locally.',
    de: 'Die ursprüngliche E-Mail ist lokal nicht mehr verfügbar.'
  },

  // ── Tasks ──
  tasksHead: { en: 'Tasks — found in your email', de: 'Aufgaben – aus E-Mails erkannt' },
  tasksSub: { en: 'Space to check off', de: 'Leertaste zum Abhaken' },
  tasksFilterStatus: { en: 'Status', de: 'Status' },
  tasksFilterOpen: { en: 'Open', de: 'Offen' },
  tasksFilterCompleted: { en: 'Completed', de: 'Erledigt' },
  tasksFilterAll: { en: 'All', de: 'Alle' },
  tasksFilterNone: { en: 'None', de: 'Keine' },
  tasksFilterNothing: { en: 'Nothing shown.', de: 'Nichts angezeigt.' },
  tasksFilterNothingSub: { en: 'All status filters are off', de: 'Alle Status-Filter sind aus' },
  tasksFilterAria: {
    en: 'Filter tasks by status. Current view: {state}',
    de: 'Aufgaben nach Status filtern. Aktuelle Ansicht: {state}'
  },
  taskFrom: { en: 'from {src}', de: 'aus {src}' },
  task: { en: 'Task', de: 'Aufgabe' },
  extractedAuto: { en: 'found automatically', de: 'automatisch erkannt' },
  source: { en: 'Source', de: 'Quelle' },
  spaceDone: { en: 'Done', de: 'Erledigt' },
  spaceReopen: { en: 'Reopen', de: 'Wieder öffnen' },
  spaceKey: { en: 'Space', de: 'Leertaste' },
  openThread: { en: 'O Open thread', de: 'O E-Mail öffnen' },
  threadFiled: { en: 'That thread no longer exists', de: 'Diese Unterhaltung gibt es nicht mehr' },
  tasksEmpty: { en: 'No tasks found yet.', de: 'Noch nichts erkannt.' },
  tasksEmptySub: { en: 'The owl reads along', de: 'Die Eule liest mit' },
  tasksAllDone: { en: 'Everything is done.', de: 'Alles erledigt.' },
  tasksAllDoneSub: {
    en: 'Completed tasks are hidden',
    de: 'Erledigte Aufgaben sind ausgeblendet'
  },

  // ── Reading sheet / task strip ──
  owlFoundTask: { en: 'The owl found a task', de: 'Die Eule fand eine Aufgabe' },
  tAdd: { en: 'T Add', de: 'T Übernehmen' },
  inYourTasks: { en: '✓ In your tasks', de: '✓ In deinen Aufgaben' },
  mailDetailsShow: { en: 'Details', de: 'Details' },
  mailDetailsHide: { en: 'Close', de: 'Schließen' },
  mailDetailsFrom: { en: 'From', de: 'Von' },
  mailDetailsSender: { en: 'Sender', de: 'Sender-Header' },
  mailDetailsTo: { en: 'To', de: 'An' },
  mailDetailsCc: { en: 'CC', de: 'CC' },
  mailDetailsBcc: { en: 'BCC', de: 'BCC' },
  mailDetailsReplyTo: { en: 'Reply to', de: 'Antwort an' },
  mailDetailsSubject: { en: 'Subject', de: 'Betreff' },
  mailDetailsSent: { en: 'Sent', de: 'Gesendet' },
  mailDetailsReceived: { en: 'Received', de: 'Empfangen' },
  mailDetailsSize: { en: 'Size', de: 'Größe' },
  mailDetailsMessageId: { en: 'Message ID', de: 'Message-ID' },
  mailDetailsSecurity: { en: 'Delivery & authentication', de: 'Zustellung & Authentifizierung' },
  mailDetailsSecurityNote: {
    en: 'Signals reported by the mail server — useful evidence, not a guarantee that the message is trustworthy.',
    de: 'Gemeldete Signale des Mailservers – hilfreiche Hinweise, aber keine Garantie, dass die E-Mail vertrauenswürdig ist.'
  },
  mailDetailsReplyMismatch: {
    en: 'The reply address uses a different domain than the visible sender.',
    de: 'Die Antwortadresse hat eine andere Domain als der angezeigte Absender.'
  },
  mailDetailsReturnPath: { en: 'Return path', de: 'Return-Path' },
  mailDetailsDeliveredTo: { en: 'Delivered to', de: 'Zugestellt an' },
  mailDetailsMailedBy: { en: 'Mailed by', de: 'Versendet über' },
  mailDetailsSignedBy: { en: 'Signed by', de: 'Signiert von' },
  mailDetailsReportedBy: { en: 'Reported by', de: 'Gemeldet von' },
  mailDetailsReceivedPath: { en: 'Received path · {n} hops', de: 'Empfangsweg · {n} Stationen' },
  mailDetailsSpamSignals: { en: 'Spam filter headers', de: 'Spamfilter-Header' },
  mailDetailsAuthPass: { en: 'passed', de: 'bestanden' },
  mailDetailsAuthFail: { en: 'failed', de: 'fehlgeschlagen' },
  mailDetailsAuthSoftfail: { en: 'soft fail', de: 'Softfail' },
  mailDetailsAuthNeutral: { en: 'neutral', de: 'neutral' },
  mailDetailsAuthTemperror: { en: 'temporary error', de: 'vorübergehender Fehler' },
  mailDetailsAuthPermerror: { en: 'configuration error', de: 'Konfigurationsfehler' },
  mailDetailsAuthNone: { en: 'not provided', de: 'nicht angegeben' },
  mailDetailsAuthUnknown: { en: 'unknown', de: 'unbekannt' },
  mailDetailsLoading: {
    en: 'Fetching technical headers from the mail server…',
    de: 'Technische Header werden vom Server abgerufen…'
  },
  mailDetailsLoaded: {
    en: 'Technical email headers loaded.',
    de: 'Technische E-Mail-Header geladen.'
  },
  mailDetailsUnavailable: {
    en: 'Technical headers are not available right now. The basic sender and recipient data cached locally remains visible above.',
    de: 'Die technischen Header sind gerade nicht verfügbar. Die lokal gespeicherten Basisdaten zu Absender und Empfängern bleiben oben sichtbar.'
  },
  mailDetailsRaw: { en: 'Raw message headers', de: 'Roh-Header' },
  mailDetailsRawTruncated: {
    en: 'Header display was capped at 512 KB.',
    de: 'Die Anzeige der Header ist auf 512 KB begrenzt.'
  },

  // ── Masthead search ──
  mastheadSearch: { en: 'Search', de: 'Suchen' },

  // ── Composer ──
  listening: { en: 'Listening', de: 'Hört zu' },
  voiceNothingHeard: {
    en: 'Could not hear anything — please dictate again',
    de: 'Nichts zu hören – bitte diktiere noch einmal'
  },
  voiceQueryStart: { en: 'Dictate your question (⌘D)', de: 'Frage diktieren (⌘D)' },
  voicePrefix: { en: 'voice:', de: 'diktat:' },
  send: { en: '↵ Send', de: '↵ Senden' },
  redraft: { en: '⇧R Redraft', de: '⇧R Neu entwerfen' },

  // ── Owl rail ──
  theOwl: { en: 'The owl', de: 'Die Eule' },
  owlQuiet: { en: 'working quietly', de: 'arbeitet leise' },
  owlAsleepNoKey: { en: 'asleep — no key.', de: 'schläft – kein Schlüssel.' },
  owlAsleepLocalOnly: {
    en: 'asleep — Local only, no local model set.',
    de: 'schläft – kein lokales Modell.'
  },
  owlListening: { en: 'listening…', de: 'hört zu…' },
  owlDraftingS: { en: 'drafting…', de: 'entwirft…' },
  railDrafts: { en: 'Drafts awaiting you', de: 'Entwürfe für dich' },
  railDraftNone: {
    en: 'None right now. Press {v} on any thread and talk — a draft appears here.',
    de: 'Gerade keine. Drück {v} bei einer Unterhaltung und sprich – der Entwurf erscheint hier.'
  },
  railReview: { en: '↵ Review', de: '↵ Prüfen' },
  railReplyTo: { en: 'Reply to {name}', de: 'Antwort an {name}' },
  railDraftDelete: { en: 'Discard draft', de: 'Entwurf verwerfen' },
  railDraftMore: { en: '+ {n} more', de: '+ {n} weitere' },
  toastDraftDeleted: { en: 'Draft discarded', de: 'Entwurf verworfen' },
  railTasksHead: { en: 'Tasks from email', de: 'Aufgaben aus E-Mails' },
  railOpenArrow: { en: '{n} open →', de: '{n} offen →' },
  railWaitingHead: { en: 'No reply yet', de: 'Noch keine Antwort' },
  railWaitingArrow: { en: '{n} waiting →', de: '{n} ausstehend →' },
  nudgeBtn: { en: 'Nudge', de: 'Stups' },
  railNudgeNote: {
    en: 'nudges drafted in your voice — you approve every send',
    de: 'Stups-Entwürfe in deinem Stil – jeder Versand braucht dein OK'
  },
  yourStyle: { en: 'Your style', de: 'Dein Stil' },
  railVoiceNote: {
    en: 'Writing as {addr} — learned from your sent replies.',
    de: 'Schreibt als {addr} – gelernt aus deinen gesendeten Antworten.'
  },

  // ── Compose overlay (feature preserved, not in the prototype) ──
  composeTo: { en: 'To', de: 'An' },
  composeCc: { en: 'CC', de: 'CC' },
  composeBcc: { en: 'BCC', de: 'BCC' },
  composeHideCc: { en: 'Hide CC', de: 'CC ausblenden' },
  composeHideBcc: { en: 'Hide BCC', de: 'BCC ausblenden' },
  composeSubject: { en: 'Subject', de: 'Betreff' },
  composeFrom: { en: 'From', de: 'Von' },
  composeFromAria: {
    en: 'Sending from {name} — choose account',
    de: 'Absender: {name} – Konto auswählen'
  },
  composeAutoSwitched: {
    en: '↳ switched to {name} — last used for {addr}',
    de: '↳ zu {name} gewechselt – zuletzt für {addr} verwendet'
  },
  composeDoubtfulAddr: {
    en: 'This address looks unusual — the domain has no dot. You can still send.',
    de: 'Die Adresse sieht ungewöhnlich aus – der Domain fehlt ein Punkt. Du kannst trotzdem senden.'
  },
  composeNoSubject: { en: 'No subject', de: 'Ohne Betreff' },
  composeDraftFiled: {
    en: 'Draft saved — NEW EMAIL brings it back',
    de: 'Entwurf gespeichert – „Neue E-Mail“ holt ihn zurück'
  },
  composeChipRemove: { en: 'Remove {addr}', de: '{addr} entfernen' },

  // ── Folder view + appearance ──
  folderUnified: { en: 'Unified inbox', de: 'Alle Posteingänge' },
  folderUnifiedSent: { en: 'All sent', de: 'Alle gesendeten' },
  folderUnifiedJunk: { en: 'All junk', de: 'Gesamter Spam' },
  folderInbox: { en: 'Inbox', de: 'Posteingang' },
  folderSent: { en: 'Sent', de: 'Gesendet' },
  folderArchive: { en: 'Archive', de: 'Archiv' },
  folderJunk: { en: 'Junk', de: 'Spam' },
  folderFavorites: { en: 'Favorites', de: 'Favoriten' },
  foldersToggle: { en: 'Folders', de: 'Ordner' },
  foldersToggleAria: { en: 'Show folders', de: 'Ordner anzeigen' },
  foldersTreeAria: { en: 'Folders', de: 'Ordner' },
  foldersJunkNote: {
    en: 'Junk stays out of the unified inbox and search.',
    de: 'Spam bleibt aus dem Posteingang und der Suche draußen.'
  },
  foldersSyncing: {
    en: 'Your own folders appear after the next sync.',
    de: 'Eigene Ordner erscheinen nach dem nächsten Abgleich.'
  },
  setAppearance: { en: 'Appearance', de: 'Darstellung' },
  setAppearanceSub: { en: 'layout, folders', de: 'Layout, Ordner' },
  appearanceHead: { en: 'Appearance', de: 'Darstellung' },
  appearanceSub: {
    en: 'Same email, same owl — pick the frame that feels like home.',
    de: 'Dieselben E-Mails, dieselbe Eule – wähle den Rahmen, in dem du dich zu Hause fühlst.'
  },
  layoutHead: { en: 'Layout', de: 'Layout' },
  layoutLetterpress: { en: 'Letterpress', de: 'Letterpress' },
  layoutLetterpressDesc: {
    en: 'Calm paper, top navigation, owl rail. The Noctua original.',
    de: 'Ruhiges Papier, Navigation oben, Eulen-Leiste. Das Noctua-Original.'
  },
  layoutClassic: { en: 'Classic', de: 'Klassisch' },
  layoutClassicDesc: {
    en: 'Folder pane on the left, command bar, blue accents — familiar if you come from Outlook.',
    de: 'Ordnerleiste links, Befehlsleiste, blaue Akzente – vertraut, wenn du von Outlook kommst.'
  },
  mailboxHead: { en: 'Folders', de: 'Ordner' },
  showFoldersLabel: { en: 'Show folders', de: 'Ordner anzeigen' },
  showFoldersHint: {
    en: "Browse each account's folders next to the unified inbox. Your own folders sync in the background once this is on.",
    de: 'Die Ordner jedes Kontos neben dem gemeinsamen Posteingang durchsuchen. Eigene Ordner werden dann im Hintergrund abgeglichen.'
  },
  junkAlways: { en: 'Always', de: 'Immer' },
  junkAlwaysNote: {
    en: 'Junk and spam folders never appear in the unified inbox, “needs you” or search — open them only on purpose.',
    de: 'Spam-Ordner erscheinen nie im gemeinsamen Posteingang, bei „Braucht dich“ oder in der Suche – nur, wenn du sie gezielt öffnest.'
  },
  classicNewMail: { en: 'New email', de: 'Neue E-Mail' },
  paneList: { en: 'List', de: 'Liste' },
  paneResizeAria: { en: 'Resize {name}', de: '{name}: Breite ändern' },
  paneResizeTip: {
    en: 'Drag to resize · double-click to collapse',
    de: 'Ziehen ändert die Breite · Doppelklick klappt ein'
  },
  paneExpandAria: { en: 'Expand {name}', de: '{name} aufklappen' },
  paneCollapseAria: { en: 'Collapse {name}', de: '{name} einklappen' },
  paneAutoCollapsedTip: {
    en: 'Collapsed because the window is narrow — click to keep it open',
    de: 'Eingeklappt, weil das Fenster schmal ist – Klick hält es offen'
  },
  themeToLight: { en: 'Switch to light mode', de: 'Zum hellen Modus wechseln' },
  themeToDark: { en: 'Switch to dark mode', de: 'Zum dunklen Modus wechseln' },
  themeHead: { en: 'Colors', de: 'Farben' },
  textSizeHead: { en: 'Text size', de: 'Textgröße' },
  textSizeDefault: { en: 'Default', de: 'Standard' },
  textSizeLarge: { en: 'Large', de: 'Groß' },
  textSizeLarger: { en: 'Larger', de: 'Größer' },
  textSizeHint: {
    en: '⌘+ and ⌘− change it from anywhere, ⌘0 resets.',
    de: '⌘+ und ⌘− ändern sie überall, ⌘0 setzt sie zurück.'
  },
  themeLight: { en: 'Light', de: 'Hell' },
  themeDark: { en: 'Dark', de: 'Dunkel' },
  panesHead: { en: 'Panes', de: 'Spalten' },
  panesHint: {
    en: 'Drag a pane’s edge to resize it; the small tab on the edge collapses it. Narrow windows collapse panes automatically so the email keeps its room.',
    de: 'Spaltenrand ziehen ändert die Breite, die kleine Lasche am Rand klappt ein. In schmalen Fenstern klappen Spalten automatisch ein, damit die E-Mail Platz behält.'
  },
  panesReset: { en: 'Reset widths', de: 'Breiten zurücksetzen' },
  barAria: { en: 'Email actions', de: 'E-Mail-Aktionen' },
  barReply: { en: 'Reply', de: 'Antworten' },
  barReplyAll: { en: 'Reply all', de: 'Allen antworten' },
  barDictate: { en: 'Dictate', de: 'Diktieren' },
  barArchive: { en: 'Archive', de: 'Archivieren' },
  barDelete: { en: 'Delete', de: 'Löschen' },
  barJunk: { en: 'Report junk', de: 'Als Spam melden' },
  barReadToggle: { en: 'Read/unread', de: 'Gelesen/ungelesen' },
  barFlagToggle: { en: 'Flag', de: 'Markieren' },
  barNotJunk: { en: 'Not junk', de: 'Kein Spam' },
  toastDeleted: { en: 'Moved to trash.', de: 'In den Papierkorb verschoben.' },
  toastJunked: { en: 'Moved to junk.', de: 'In den Spam-Ordner verschoben.' },
  classicSearch: { en: 'Search or ask the owl', de: 'Suchen oder die Eule fragen' },
  classicAppsAria: { en: 'Apps', de: 'Apps' },
  classicMail: { en: 'Email', de: 'E-Mail' },
  classicWaiting: { en: 'Waiting', de: 'Ausstehend' },
  classicTasks: { en: 'Tasks', de: 'Aufgaben' },
  classicCalendar: { en: 'Calendar', de: 'Kalender' },
  classicOwl: { en: 'Owl', de: 'Eule' },
  classicSettings: { en: 'Settings', de: 'Einstellungen' },
  mboxInbox: { en: 'Inbox', de: 'Posteingang' },
  mboxSent: { en: 'Sent', de: 'Gesendet' },
  mboxSpam: { en: 'Spam', de: 'Spam' },
  mboxSentNote: {
    en: 'Sent by you. If it awaits a reply, you’ll find it under WAITING.',
    de: 'Von dir gesendet. Wenn sie auf eine Antwort wartet, findest du sie unter AUSSTEHEND.'
  },
  mboxSpamNote: {
    en: 'Sorted out by the owl — links here are disarmed.',
    de: 'Von der Eule aussortiert – Links sind hier deaktiviert.'
  },
  echoSending: { en: 'Sending', de: 'Wird gesendet' },
  echoSendFailed: { en: 'Send failed', de: 'Nicht gesendet' },
  echoSendUnknown: { en: 'May have been sent', de: 'Vielleicht gesendet' },
  echoSendUnknownHint: {
    en: 'May have been sent — check Sent folder',
    de: 'Möglicherweise gesendet – sieh im Ordner „Gesendet“ nach'
  },
  composeDraftRestored: { en: 'Draft restored', de: 'Entwurf wiederhergestellt' },
  // ── Event suggestions from mails (AI) ──
  eventSuggestHead: { en: 'Add to calendar?', de: 'In den Kalender eintragen?' },
  eventSuggestProposed: { en: 'Proposed', de: 'Vorschlag' },
  eventSuggestConfirmed: { en: 'Confirmed', de: 'Bestätigt' },
  eventSuggestWhen: { en: 'When', de: 'Wann' },
  eventSuggestWhere: { en: 'Where', de: 'Wo' },
  eventSuggestAdd: { en: 'Add', de: 'Hinzufügen' },
  eventSuggestEdit: { en: 'Edit…', de: 'Bearbeiten…' },
  eventSuggestDismiss: { en: 'Dismiss', de: 'Verwerfen' },
  eventSuggestAdded: { en: 'Added to your calendar', de: 'Zum Kalender hinzugefügt' },
  eventSuggestOpen: { en: 'Open in calendar', de: 'Im Kalender öffnen' },
  eventSuggestNoCalendar: { en: 'No writable calendar', de: 'Kein Kalender mit Schreibzugriff' },
  toastEventAdded: { en: 'Event added — {title}', de: 'Termin hinzugefügt – {title}' },
  toastEventAddFailed: {
    en: 'Event could not be added',
    de: 'Der Termin konnte nicht hinzugefügt werden'
  },
  draftCalendarHead: { en: 'Availability in drafts', de: 'Verfügbarkeit in Entwürfen' },
  draftCalendarSub: {
    en: 'Reply drafts can propose free slots',
    de: 'Antwortentwürfe können freie Zeiten vorschlagen'
  },
  draftCalendarToggle: {
    en: 'Use my calendar for meeting requests',
    de: 'Meinen Kalender bei Terminanfragen nutzen'
  },
  draftCalendarNoteOn: {
    en: 'Only free time slots (no titles, places or attendees) go into the prompt — and to the AI provider you chose.',
    de: 'Nur freie Zeitfenster (keine Titel, Orte oder Teilnehmende) gehen in den Prompt – und damit an den gewählten KI-Anbieter.'
  },
  draftCalendarNoteOff: {
    en: 'Drafts never see your calendar.',
    de: 'Entwürfe sehen deinen Kalender nie.'
  },
  draftCalendarNoAccount: {
    en: 'Takes effect once a calendar account is connected.',
    de: 'Wirkt, sobald ein Kalender verbunden ist.'
  },
  localThinkingHead: { en: 'Thinking models', de: 'Denkende Modelle' },
  localThinkingSub: {
    en: 'Local models may reason while writing',
    de: 'Lokale Modelle dürfen beim Schreiben nachdenken'
  },
  localThinkingToggle: {
    en: 'Let local models think while drafting replies',
    de: 'Lokale Modelle beim Entwerfen nachdenken lassen'
  },
  localThinkingNoteOn: {
    en: 'Measured on a 9B model: a better reply, but 50–90 s per draft instead of 0.3 s. The composer shows "thinking…" while the model works. If an answer still comes back empty, Noctua repeats the request without thinking.',
    de: 'Gemessen an einem 9B-Modell: bessere Antwort, aber 50–90 s pro Entwurf statt 0,3 s. Der Editor zeigt so lange „denkt nach …“. Kommt trotzdem nichts zurück, wiederholt Noctua die Anfrage ohne Nachdenken.'
  },
  localThinkingNoteOff: {
    en: 'Drafts are written immediately. Thinking stays off for local models; it does not affect cloud providers.',
    de: 'Entwürfe entstehen sofort. Für lokale Modelle bleibt das Nachdenken aus; für Cloud-Anbieter ändert sich nichts.'
  },

  tasksAutoHead: { en: 'Tasks from email', de: 'Aufgaben aus E-Mails' },
  tasksAutoSub: {
    en: 'The owl spots to-dos while reading',
    de: 'Die Eule erkennt To-dos beim Lesen'
  },
  tasksAutoToggle: { en: 'Create tasks automatically', de: 'Aufgaben automatisch anlegen' },
  tasksAutoNoteOn: {
    en: 'Found tasks go straight to your list.',
    de: 'Gefundene Aufgaben landen direkt in deiner Liste.'
  },
  tasksAutoNoteOff: {
    en: 'Suggestion in the email only — accept with T.',
    de: 'Nur als Vorschlag in der E-Mail – übernehmen mit T.'
  },

  // Mail basics (audit A1–A5): forward, attachments, delete, read state, flag
  mailActionsAria: { en: 'Email actions', de: 'E-Mail-Aktionen' },
  mailActArchive: { en: 'Archive', de: 'Ablegen' },
  mailActDelete: { en: 'Delete', de: 'Löschen' },
  mailActMarkRead: { en: 'Mark read', de: 'Als gelesen' },
  mailActMarkUnread: { en: 'Mark unread', de: 'Als ungelesen' },
  mailActFlag: { en: 'Flag', de: 'Markieren' },
  mailActUnflag: { en: 'Unflag', de: 'Markierung weg' },
  mailActForward: { en: 'Forward', de: 'Weiterleiten' },
  mailActJunk: { en: 'Junk', de: 'Spam' },
  toastMarkedRead: { en: 'Marked as read.', de: 'Als gelesen markiert.' },
  toastMarkedUnread: { en: 'Marked as unread.', de: 'Als ungelesen markiert.' },
  toastFlagged: { en: 'Flagged.', de: 'Markiert.' },
  toastUnflagged: { en: 'Flag removed.', de: 'Markierung entfernt.' },
  replySubjectLabel: { en: 'Subject', de: 'Betreff' },
  replySubjectEdit: { en: 'Click to change the subject', de: 'Klicken, um den Betreff zu ändern' },
  composeAttach: { en: 'Attach file', de: 'Datei anhängen' },
  composeAttachmentsAria: { en: 'Attachments', de: 'Anhänge' },
  composeRemoveAttachment: { en: 'Remove {name}', de: '{name} entfernen' },
  composeDropFiles: { en: 'Drop files to attach', de: 'Dateien zum Anhängen loslassen' },
  composeTooManyFiles: {
    en: 'At most 20 attachments per email.',
    de: 'Höchstens 20 Anhänge pro E-Mail.'
  },
  composeTooLarge: {
    en: 'Attachments may total at most 18 MB.',
    de: 'Anhänge dürfen zusammen höchstens 18 MB groß sein.'
  },
  composeAttachFailed: {
    en: 'The file could not be read.',
    de: 'Die Datei konnte nicht gelesen werden.'
  },
  composeForgotAttachment: {
    en: 'Your text mentions an attachment, but nothing is attached.',
    de: 'Dein Text erwähnt einen Anhang, aber es ist nichts angehängt.'
  },
  composeSendAnyway: { en: 'Send anyway', de: 'Trotzdem senden' },
  composeDraftSetAside: {
    en: 'Your unsent email was set aside for the forward.',
    de: 'Deine ungesendete E-Mail wurde für die Weiterleitung beiseitegelegt.'
  },
  composeDraftBringBack: { en: 'Bring back', de: 'Zurückholen' },
  helpForward: { en: 'Forward', de: 'Weiterleiten' },
  helpDelete: { en: 'Delete (with undo)', de: 'Löschen (mit Rückgängig)' },
  helpToggleRead: { en: 'Mark unread / read', de: 'Als ungelesen / gelesen markieren' },
  helpFlag: { en: 'Flag / unflag', de: 'Markieren / Markierung entfernen' }
} as const
