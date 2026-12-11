export const CALENDAR_STRINGS = {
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
  }
} as const
