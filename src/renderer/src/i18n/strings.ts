// String table of the Letterpress design (from the original design handoff).
// ("Noctua Mail.dc.html" = EN canonical, "Noctua Mail DE.dc.html" = DE).
// Placeholders in {braces} are replaced by t().

export type Lang = 'de' | 'en'

const table = {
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

  // ── Calendar accounts (CalDAV, Phase 2.1) ──
  taskSyncHead: { en: 'Sync tasks (CalDAV)', de: 'Aufgaben synchronisieren (CalDAV)' },
  taskSyncNote: {
    en: 'Accepted tasks and one calendar’s task list stay in sync both ways. Owl suggestions you haven’t accepted are never uploaded; dismissing or deleting a task removes it on the server too.',
    de: 'Übernommene Aufgaben und die Aufgabenliste eines Kalenders werden in beide Richtungen abgeglichen. Nicht übernommene Vorschläge der Eule werden nie hochgeladen. Wenn du eine Aufgabe verwirfst oder löschst, verschwindet sie auch auf dem Server.'
  },
  taskSyncOff: { en: 'Off', de: 'Aus' },
  taskSyncPending: { en: 'Waiting to sync', de: 'Wartet auf Abgleich' },
  taskSyncSynced: { en: 'In sync with CalDAV', de: 'Mit CalDAV abgeglichen' },
  taskSyncConflict: {
    en: 'Conflict — the server version was kept',
    de: 'Konflikt – die Version vom Server wurde behalten'
  },
  calHead: { en: 'Calendars (CalDAV)', de: 'Kalender (CalDAV)' },
  calNote: {
    en: 'Nextcloud, mailbox.org, Fastmail, Posteo, iCloud (app password) and other CalDAV servers. Sign-in works over HTTPS only.',
    de: 'Nextcloud, mailbox.org, Fastmail, Posteo, iCloud (App-Passwort) und andere CalDAV-Server. Die Anmeldung funktioniert nur über HTTPS.'
  },
  calAdd: { en: '+ Add calendar', de: '+ Kalender hinzufügen' },
  calEmpty: {
    en: 'No calendar connected yet.',
    de: 'Noch kein Kalender verbunden.'
  },
  calFromMail: {
    en: 'Use an email account as a template…',
    de: 'E-Mail-Konto als Vorlage verwenden…'
  },
  calNamePh: { en: 'name, e.g. Nextcloud', de: 'Name, z. B. Nextcloud' },
  calServerPh: {
    en: 'server URL, domain or email address',
    de: 'Server-URL, Domain oder E-Mail-Adresse'
  },
  calUserPh: { en: 'username', de: 'Benutzername' },
  calPassPh: { en: 'password / app password', de: 'Passwort / App-Passwort' },
  calReusePassword: {
    en: 'Use the password of the email account (stays in the vault, stored separately)',
    de: 'Passwort des E-Mail-Kontos übernehmen (bleibt im Tresor, wird separat gespeichert)'
  },
  calTest: { en: 'Test', de: 'Testen' },
  calHttpsNote: { en: 'https:// only', de: 'nur https://' },
  calFound: {
    en: 'Found {n} calendar(s) on {host}',
    de: '{n} Kalender auf {host} gefunden'
  },
  calScheduling: { en: 'server-side invitations', de: 'Einladungen über den Server' },
  calConnected: {
    en: 'Calendar connected ({n} calendars)',
    de: 'Kalender verbunden ({n} Kalender)'
  },
  calTestOk: { en: 'Connection OK — {n} calendars', de: 'Verbindung OK – {n} Kalender' },
  calRefresh: { en: 'Sync now', de: 'Jetzt abgleichen' },
  calRemove: { en: 'Disconnect', de: 'Trennen' },
  calRemoveConfirm: { en: 'Yes, disconnect', de: 'Ja, trennen' },
  calSyncing: { en: 'syncing···', de: 'gleicht ab···' },
  calSynced: { en: 'synced {time}', de: 'abgeglichen {time}' },
  calPending: { en: '{n} waiting to upload', de: '{n} warten auf den Upload' },
  calDead: { en: '{n} not applied', de: '{n} nicht übernommen' },
  cardSync: { en: 'Sync contacts (CardDAV)', de: 'Kontakte synchronisieren (CardDAV)' },
  cardNote: {
    en: 'Read-only: address books feed recipient suggestions. Edit contacts in Nextcloud.',
    de: 'Nur Lesezugriff: Adressbücher liefern die Vorschläge für Empfänger. Kontakte bearbeitest du z. B. in Nextcloud.'
  },
  cardCount: { en: '{n} contacts', de: '{n} Kontakte' },
  cardSynced: { en: 'contacts synced {time}', de: 'Kontakte abgeglichen {time}' },
  cardOn: { en: 'on', de: 'an' },
  cardOff: { en: 'off', de: 'aus' },
  calVisible: { en: 'visible', de: 'sichtbar' },
  calHidden: { en: 'hidden', de: 'ausgeblendet' },
  calReadOnly: { en: 'Read-only', de: 'Nur lesen' },
  calConflictConflict: {
    en: 'Calendar: “{title}” was changed on the server meanwhile — the server version was kept, your edit was not applied.',
    de: 'Kalender: „{title}“ wurde zwischenzeitlich auf dem Server geändert – die Serverversion bleibt erhalten, deine Änderung wurde nicht übernommen.'
  },
  calConflictGone: {
    en: 'Calendar: “{title}” was deleted on the server — your edit was not applied.',
    de: 'Kalender: „{title}“ wurde auf dem Server gelöscht – deine Änderung wurde nicht übernommen.'
  },
  calConflictForbidden: {
    en: 'Calendar: the server refused your change to “{title}”.',
    de: 'Kalender: Der Server hat deine Änderung an „{title}“ abgelehnt.'
  },
  calConflictAttempts: {
    en: 'Calendar: “{title}” could not be uploaded and was reverted.',
    de: 'Kalender: „{title}“ konnte nicht hochgeladen werden und wurde zurückgesetzt.'
  },

  // ── Calendar view (Phase 2.2) ──
  navCalendar: { en: 'Calendar', de: 'Kalender' },
  cmdGoCalendar: { en: 'Go to Calendar', de: 'Zum Kalender' },
  helpCalView: {
    en: 'calendar: day · week · month · today',
    de: 'Kalender: Tag · Woche · Monat · Heute'
  },
  helpCalMove: { en: 'calendar: previous / next period', de: 'Kalender: Zeitraum zurück / vor' },
  helpCalEvent: {
    en: 'calendar: new · open · delete event',
    de: 'Kalender: Termin neu · öffnen · löschen'
  },
  railAgendaHead: { en: 'Today', de: 'Heute' },
  railAgendaArrow: { en: 'calendar →', de: 'Kalender →' },
  railAgendaNone: { en: 'Nothing more on the calendar today.', de: 'Heute steht nichts mehr an.' },
  cvTomorrow: { en: 'Tomorrow', de: 'Morgen' },
  cvMore: { en: '+{n} more', de: '+{n} weitere' },
  cvKeyView: { en: 'view', de: 'Ansicht' },
  cvKeyToday: { en: 'today', de: 'heute' },
  cvKeyNew: { en: 'new', de: 'neu' },
  cvRecurring: { en: 'Recurring event', de: 'Serientermin' },
  cvPendingTip: { en: 'Not synced to the server yet', de: 'Noch nicht mit dem Server abgeglichen' },
  cvPending: { en: 'Not synced yet', de: 'Nicht abgeglichen' },
  cvNoTitle: { en: '(No title)', de: '(Ohne Titel)' },
  cvAllDayShort: { en: 'All day', de: 'Ganztägig' },
  cvAllDay: { en: 'All day', de: 'Ganztägig' },
  cvNewAllDayOn: { en: 'New all-day event on {day}', de: 'Neuer ganztägiger Termin am {day}' },
  cvNoAccount: { en: 'No calendar connected yet.', de: 'Noch kein Kalender verbunden.' },
  cvNoAccountSub: {
    en: 'Connect a CalDAV calendar — Nextcloud, Fastmail, iCloud …',
    de: 'Verbinde einen CalDAV-Kalender – Nextcloud, Fastmail, iCloud …'
  },
  cvOpenSettings: {
    en: 'Set up in settings → accounts',
    de: 'In den Einstellungen → Konten einrichten'
  },
  cvNoWritable: {
    en: 'No writable calendar available.',
    de: 'Kein Kalender mit Schreibzugriff vorhanden.'
  },
  cvNoCalendars: {
    en: 'No calendars yet — they appear after the first sync.',
    de: 'Noch keine Kalender – sie erscheinen nach dem ersten Abgleich.'
  },
  cvPrev: { en: 'Previous', de: 'Zurück' },
  cvNext: { en: 'Next', de: 'Weiter' },
  cvToday: { en: 'Today', de: 'Heute' },
  cvViewSwitch: { en: 'Calendar view', de: 'Kalenderansicht' },
  cvDay: { en: 'Day', de: 'Tag' },
  cvWeek: { en: 'Week', de: 'Woche' },
  cvMonth: { en: 'Month', de: 'Monat' },
  cvNew: { en: '+ New', de: '+ Neu' },
  cvHead: { en: 'Calendar', de: 'Kalender' },
  cvCalendars: { en: 'Calendars', de: 'Kalender' },
  cvPrevMonth: { en: 'Previous month', de: 'Vorheriger Monat' },
  cvNextMonth: { en: 'Next month', de: 'Nächster Monat' },
  cvMiniLabel: { en: 'Month overview', de: 'Monatsübersicht' },
  cvColor: { en: 'Color', de: 'Farbe' },
  cvColorFor: { en: 'Color of {name}', de: 'Farbe von {name}' },
  cvColorDefault: { en: 'Default', de: 'Standard' },
  cvQuickTitle: { en: 'New event', de: 'Neuer Termin' },
  cvTitle: { en: 'Title', de: 'Titel' },
  cvTitlePh: { en: 'Add a title', de: 'Titel hinzufügen' },
  cvSave: { en: 'Save', de: 'Speichern' },
  cvMoreOptions: { en: 'More …', de: 'Mehr …' },
  cvSaveFailed: {
    en: 'Could not save the event: {err}',
    de: 'Der Termin konnte nicht gespeichert werden: {err}'
  },
  cvDeleteFailed: {
    en: 'Could not delete the event: {err}',
    de: 'Der Termin konnte nicht gelöscht werden: {err}'
  },
  cvErrEnd: { en: 'The end must be after the start.', de: 'Das Ende muss nach dem Beginn liegen.' },
  cvErrUntil: {
    en: 'The end of the repeat must not be before the start.',
    de: 'Das Ende der Wiederholung darf nicht vor dem Beginn liegen.'
  },
  cvErrTime: {
    en: 'Please enter valid dates and times (HH:mm).',
    de: 'Bitte gib gültige Daten und Uhrzeiten (HH:mm) ein.'
  },
  cvEditorNew: { en: 'New event', de: 'Neuer Termin' },
  cvEditorEdit: { en: 'Event', de: 'Termin' },
  cvClose: { en: 'Close', de: 'Schließen' },
  cvCalendar: { en: 'Calendar', de: 'Kalender' },
  cvCalendarFixed: {
    en: 'An existing event cannot be moved to another calendar.',
    de: 'Ein vorhandener Termin kann nicht in einen anderen Kalender verschoben werden.'
  },
  cvWhen: { en: 'When', de: 'Wann' },
  cvFrom: { en: 'From', de: 'Von' },
  cvTo: { en: 'To', de: 'Bis' },
  cvFromTime: { en: 'Start time', de: 'Startzeit' },
  cvToTime: { en: 'End time', de: 'Endzeit' },
  cvTimezone: { en: 'Zone', de: 'Zone' },
  cvTimezoneShow: { en: 'Time zone …', de: 'Zeitzone …' },
  cvTimezoneFloating: { en: 'Floating (no time zone)', de: 'Ohne Zeitzone (gleitend)' },
  cvRepeat: { en: 'Repeat', de: 'Wiederholung' },
  cvRecNone: { en: 'Does not repeat', de: 'Keine Wiederholung' },
  cvRecDaily: { en: 'Daily', de: 'Täglich' },
  cvRecWeekly: { en: 'Weekly', de: 'Wöchentlich' },
  cvRecMonthly: { en: 'Monthly', de: 'Monatlich' },
  cvRecYearly: { en: 'Yearly', de: 'Jährlich' },
  cvEvery: { en: 'every', de: 'alle' },
  cvUnitDay: { en: 'day(s)', de: 'Tag(e)' },
  cvUnitWeek: { en: 'week(s)', de: 'Woche(n)' },
  cvUnitMonth: { en: 'month(s)', de: 'Monat(e)' },
  cvUnitYear: { en: 'year(s)', de: 'Jahr(e)' },
  cvOnDays: { en: 'On weekdays', de: 'An Wochentagen' },
  cvRecEnds: { en: 'Repeat ends', de: 'Wiederholung endet' },
  cvEndNever: { en: 'never', de: 'nie' },
  cvEndUntil: { en: 'on a date', de: 'an einem Datum' },
  cvEndCount: { en: 'after n times', de: 'nach n Terminen' },
  cvRecCustom: {
    en: 'Custom repeat rule (kept as is):',
    de: 'Eigene Wiederholungsregel (bleibt unverändert):'
  },
  cvRecReplace: { en: 'Replace with a simple rule', de: 'Durch einfache Regel ersetzen' },
  cvAlarm: { en: 'Reminder', de: 'Erinnerung' },
  cvAlarmNone: { en: 'None', de: 'Keine' },
  cvAlarmAtStart: { en: 'At start', de: 'Zu Beginn' },
  cvAlarm5: { en: '5 minutes before', de: '5 Minuten vorher' },
  cvAlarm10: { en: '10 minutes before', de: '10 Minuten vorher' },
  cvAlarm15: { en: '15 minutes before', de: '15 Minuten vorher' },
  cvAlarm30: { en: '30 minutes before', de: '30 Minuten vorher' },
  cvAlarm60: { en: '1 hour before', de: '1 Stunde vorher' },
  cvAlarm1440: { en: '1 day before', de: '1 Tag vorher' },
  cvAlarmCustom: { en: 'Custom ({n}) — kept', de: 'Eigene ({n}) – bleibt erhalten' },
  cvShowAs: { en: 'Show as', de: 'Anzeigen als' },
  cvBusy: { en: 'Busy', de: 'Beschäftigt' },
  cvFree: { en: 'Free', de: 'Frei' },
  cvLocation: { en: 'Location', de: 'Ort' },
  cvDescription: { en: 'Notes', de: 'Notizen' },
  cvAttendees: { en: 'Attendees', de: 'Teilnehmende' },
  cvAttendeeAddPh: {
    en: 'Add attendee: name or address',
    de: 'Teilnehmende hinzufügen: Name oder Adresse'
  },
  cvAttendeeRemove: { en: 'Remove {addr}', de: '{addr} entfernen' },
  cvAttendeeRole: { en: 'Role of {addr}', de: 'Rolle von {addr}' },
  cvRoleReq: { en: 'required', de: 'erforderlich' },
  cvRoleOpt: { en: 'optional', de: 'optional' },
  cvRoleOther: { en: 'observer', de: 'zur Info' },
  cvYou: { en: 'you', de: 'du' },
  cvPartNew: { en: 'new', de: 'neu' },
  cvOrganizerOnly: {
    en: 'Only the organizer can change attendees.',
    de: 'Nur der Organisator kann Teilnehmende ändern.'
  },
  cvNotify: {
    en: 'Send invitations and updates to attendees',
    de: 'Einladungen und Änderungen an Teilnehmende senden'
  },
  cvNotifyDelete: {
    en: 'Notify attendees of the cancellation',
    de: 'Teilnehmende über die Absage informieren'
  },
  cvNotifyServer: {
    en: 'Your calendar server sends the invitations.',
    de: 'Dein Kalenderserver verschickt die Einladungen.'
  },
  cvDiffAdded: { en: '{n} new invitation(s)', de: '{n} neue Einladung(en)' },
  cvDiffRemoved: { en: '{n} cancellation(s)', de: '{n} Absage(n)' },
  cvRsvpHead: { en: 'Your response', de: 'Deine Antwort' },
  cvRsvpYes: { en: 'Accept', de: 'Zusagen' },
  cvRsvpMaybe: { en: 'Tentative', de: 'Mit Vorbehalt' },
  cvRsvpNo: { en: 'Decline', de: 'Absagen' },
  cvRsvpFailed: {
    en: 'Could not send the reply: {err}',
    de: 'Die Antwort konnte nicht gesendet werden: {err}'
  },
  cvRsvpSent: { en: 'Reply sent', de: 'Antwort gesendet' },
  cvFbHead: { en: 'Availability 08–20', de: 'Verfügbarkeit 08–20' },
  cvFbUnavailable: { en: 'no information', de: 'keine Angaben' },
  cvFbLoading: { en: 'loading…', de: 'lädt…' },
  cvFbNext: { en: 'Next free slot for everyone', de: 'Nächste freie Zeit für alle' },
  cvFbNone: {
    en: 'No common free slot in the next 10 working days.',
    de: 'In den nächsten 10 Arbeitstagen gibt es keine gemeinsame freie Zeit.'
  },
  cvFbUnknown: {
    en: 'Not considered (no availability information): {n}',
    de: 'Nicht berücksichtigt (keine Angaben): {n}'
  },
  cvFbFailed: {
    en: 'Availability could not be loaded.',
    de: 'Die Verfügbarkeit konnte nicht abgerufen werden.'
  },
  cvFbTentative: { en: 'tentative', de: 'vorläufig' },
  cvFbThisEvent: { en: 'this event', de: 'dieser Termin' },
  cvOrganizer: { en: 'Organizer', de: 'Organisator' },
  cvPartAccepted: { en: 'accepted', de: 'zugesagt' },
  cvPartDeclined: { en: 'declined', de: 'abgesagt' },
  cvPartTentative: { en: 'tentative', de: 'mit Vorbehalt' },
  cvPartNeeds: { en: 'no reply', de: 'offen' },
  cvPartDelegated: { en: 'delegated', de: 'delegiert' },
  cvDelete: { en: 'Delete', de: 'Löschen' },
  cvDeleteConfirm: { en: 'Delete this event?', de: 'Diesen Termin löschen?' },
  cvDeleteTitle: { en: 'Delete event', de: 'Termin löschen' },
  cvDeleteHasAttendees: {
    en: 'This event has {n} attendee(s).',
    de: 'Dieser Termin hat {n} Teilnehmende.'
  },
  cvScopeEditHead: {
    en: 'Recurring event — apply change to',
    de: 'Serientermin – änderung gilt für'
  },
  cvScopeDeleteHead: { en: 'Recurring event — delete', de: 'Serientermin – löschen' },
  cvScopeThis: { en: 'Only this event', de: 'Nur diesen Termin' },
  cvScopeFollowing: { en: 'This and following events', de: 'Diesen und alle folgenden' },
  cvScopeAll: { en: 'All events', de: 'Alle Termine' },
  cvLoading: { en: 'Loading …', de: 'Lädt…' },
  cvLoadFailed: {
    en: 'The event could not be loaded.',
    de: 'Der Termin konnte nicht geladen werden.'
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
  toastLangSwitched: { en: 'Language: English', de: 'Sprache: Deutsch' },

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
  },

  // Rules with AI condition
  ruleAiCondition: { en: 'AI condition', de: 'KI-Bedingung' },
  ruleAiNeedsModel: {
    en: 'Needs a decision model (Settings → AI) — skipped until then.',
    de: 'Braucht ein Entscheidungsmodell (Einstellungen → KI) – wird bis dahin übersprungen.'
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

export type StringKey = keyof typeof table
export const STRINGS: Record<StringKey, { en: string; de: string }> = table
