import { app, Menu, shell, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import { isDev } from './dev-mode'
import { getSetting } from './db'
import { getOrgConfig, helpLinks, productName, resolveUpdateFeed } from './org-config'
import type { PushChannel, PushPayload } from '@shared/ipc-contract'

type PushFn = <C extends PushChannel>(channel: C, payload: PushPayload<C>) => void
type MenuLang = 'de' | 'en'

// Menu copy follows the UI language (ui.language; unset = German, like the renderer).
const L = {
  about: { de: 'Über {name}', en: 'About {name}' },
  checkUpdates: { de: 'Nach Updates suchen …', en: 'Check for Updates…' },
  settings: { de: 'Einstellungen…', en: 'Settings…' },
  services: { de: 'Dienste', en: 'Services' },
  hide: { de: '{name} ausblenden', en: 'Hide {name}' },
  hideOthers: { de: 'Andere ausblenden', en: 'Hide Others' },
  unhide: { de: 'Alle einblenden', en: 'Show All' },
  quit: { de: '{name} beenden', en: 'Quit {name}' },
  file: { de: 'Ablage', en: 'File' },
  newMail: { de: 'Neue E-Mail', en: 'New Email' },
  search: { de: 'Suchen', en: 'Search' },
  addAccount: { de: 'Konto hinzufügen…', en: 'Add Account…' },
  closeWindow: { de: 'Fenster schließen', en: 'Close Window' },
  edit: { de: 'Bearbeiten', en: 'Edit' },
  undo: { de: 'Widerrufen', en: 'Undo' },
  redo: { de: 'Wiederholen', en: 'Redo' },
  cut: { de: 'Ausschneiden', en: 'Cut' },
  copy: { de: 'Kopieren', en: 'Copy' },
  paste: { de: 'Einsetzen', en: 'Paste' },
  selectAll: { de: 'Alles auswählen', en: 'Select All' },
  view: { de: 'Darstellung', en: 'View' },
  inbox: { de: 'Posteingang', en: 'Inbox' },
  waiting: { de: 'Ausstehend', en: 'Waiting' },
  tasks: { de: 'Aufgaben', en: 'Tasks' },
  calendar: { de: 'Kalender', en: 'Calendar' },
  chat: { de: 'Suchen & die Eule fragen', en: 'Search & Ask the Owl' },
  fullscreen: { de: 'Vollbild ein/aus', en: 'Toggle Full Screen' },
  reload: { de: 'Neu laden (Dev)', en: 'Reload (Dev)' },
  devtools: { de: 'DevTools (Dev)', en: 'DevTools (Dev)' },
  message: { de: 'E-Mail', en: 'Message' },
  reply: { de: 'Antworten', en: 'Reply' },
  replyAll: { de: 'Allen antworten', en: 'Reply All' },
  forward: { de: 'Weiterleiten', en: 'Forward' },
  archive: { de: 'Ablegen', en: 'Archive' },
  delete: { de: 'Löschen', en: 'Delete' },
  toggleRead: { de: 'Als ungelesen/gelesen markieren', en: 'Mark as Unread/Read' },
  toggleFlag: { de: 'Markieren (Flagge) ein/aus', en: 'Flag/Unflag' },
  window: { de: 'Fenster', en: 'Window' },
  minimize: { de: 'Im Dock ablegen', en: 'Minimize' },
  zoom: { de: 'Zoomen', en: 'Zoom' },
  front: { de: 'Alle nach vorne bringen', en: 'Bring All to Front' },
  help: { de: 'Hilfe', en: 'Help' },
  shortcuts: { de: 'Tastaturkürzel', en: 'Keyboard Shortcuts' },
  onGithub: { de: 'Noctua auf GitHub', en: 'Noctua on GitHub' },
  homepage: { de: '{name}-Startseite', en: '{name} Website' },
  support: { de: 'Support', en: 'Support' },
  copyright: { de: 'E-Mail-Client mit KI · Tim Sigl', en: 'AI email client · Tim Sigl' }
} as const

export type MenuStringKey = keyof typeof L

export function menuLabel(lang: MenuLang, key: MenuStringKey, name = ''): string {
  return L[key][lang].replaceAll('{name}', name)
}

export function menuLanguage(value: string | null | undefined): MenuLang {
  return value === 'en' ? 'en' : 'de'
}

let lastInstall: { push: PushFn; getWindow: () => BrowserWindow | null } | null = null

/** Rebuilds the menu, e.g. after the UI language changed. */
export function refreshAppMenu(): void {
  if (lastInstall) installAppMenu(lastInstall.push, lastInstall.getWindow)
}

/** Native app menu with Noctua actions for dev and release bundles. */
export function installAppMenu(push: PushFn, getWindow: () => BrowserWindow | null): void {
  lastInstall = { push, getWindow }
  const name = productName()
  const lang = menuLanguage(getSetting('ui.language'))
  const tr = (key: MenuStringKey): string => menuLabel(lang, key, name)
  const links = helpLinks()
  app.setAboutPanelOptions({
    applicationName: name,
    applicationVersion: app.getVersion(),
    copyright: tr('copyright'),
    credits: getOrgConfig()
      ? 'Vorsortierung, Entwürfe und E-Mail-Chat laufen über die eingerichteten KI-Anbieter;\nSuchmodell lokal auf diesem Mac.'
      : 'Vorsortierung, Entwürfe und E-Mail-Chat laufen über OpenRouter;\nSuchmodell lokal auf diesem Mac.'
  })

  const send = (action: PushPayload<'app:menuAction'>['action']): void => {
    const win = getWindow()
    if (win && !win.isDestroyed()) {
      win.show()
      win.focus()
    }
    push('app:menuAction', { action })
  }

  const template: MenuItemConstructorOptions[] = [
    {
      label: name,
      submenu: [
        { label: tr('about'), role: 'about' },
        // Org config "updates: off" also hides the menu item
        ...(resolveUpdateFeed().mode === 'off'
          ? []
          : [{ label: tr('checkUpdates'), click: () => send('checkUpdates') }]),
        { type: 'separator' },
        {
          label: tr('settings'),
          accelerator: 'Cmd+,',
          click: () => send('settings')
        },
        { type: 'separator' },
        { role: 'services', label: tr('services') },
        { type: 'separator' },
        { role: 'hide', label: tr('hide') },
        { role: 'hideOthers', label: tr('hideOthers') },
        { role: 'unhide', label: tr('unhide') },
        { type: 'separator' },
        { role: 'quit', label: tr('quit') }
      ]
    },
    {
      label: tr('file'),
      submenu: [
        {
          label: tr('newMail'),
          accelerator: 'Cmd+N',
          click: () => send('compose')
        },
        {
          label: tr('search'),
          accelerator: 'Cmd+F',
          click: () => send('search')
        },
        { type: 'separator' },
        {
          label: tr('addAccount'),
          click: () => send('addAccount')
        },
        { type: 'separator' },
        { role: 'close', label: tr('closeWindow') }
      ]
    },
    {
      label: tr('edit'),
      submenu: [
        { role: 'undo', label: tr('undo') },
        { role: 'redo', label: tr('redo') },
        { type: 'separator' },
        { role: 'cut', label: tr('cut') },
        { role: 'copy', label: tr('copy') },
        { role: 'paste', label: tr('paste') },
        { role: 'selectAll', label: tr('selectAll') }
      ]
    },
    {
      label: tr('view'),
      submenu: [
        { label: tr('inbox'), accelerator: 'Cmd+1', click: () => send('inbox') },
        { label: tr('waiting'), accelerator: 'Cmd+2', click: () => send('waiting') },
        { label: tr('tasks'), accelerator: 'Cmd+3', click: () => send('tasks') },
        { label: tr('calendar'), accelerator: 'Cmd+4', click: () => send('calendar') },
        { type: 'separator' },
        // Deliberately without accelerator: ⌘5 is gone, / and ⌘F lead to search
        { label: tr('chat'), click: () => send('chat') },
        { type: 'separator' },
        { role: 'togglefullscreen', label: tr('fullscreen') },
        ...(isDev
          ? ([
              { type: 'separator' },
              { role: 'reload', label: tr('reload') },
              { role: 'toggleDevTools', label: tr('devtools') }
            ] as MenuItemConstructorOptions[])
          : [])
      ]
    },
    {
      label: tr('message'),
      submenu: [
        // Single-key shortcuts are shown for discovery but handled by the
        // renderer keymap (registerAccelerator: false), so typing in a field
        // never triggers them.
        {
          label: tr('reply'),
          accelerator: 'R',
          registerAccelerator: false,
          click: () => send('reply')
        },
        {
          label: tr('replyAll'),
          accelerator: 'A',
          registerAccelerator: false,
          click: () => send('replyAll')
        },
        {
          label: tr('forward'),
          accelerator: 'F',
          registerAccelerator: false,
          click: () => send('forward')
        },
        { type: 'separator' },
        {
          label: tr('archive'),
          accelerator: 'E',
          registerAccelerator: false,
          click: () => send('archive')
        },
        {
          label: tr('delete'),
          accelerator: 'Backspace',
          registerAccelerator: false,
          click: () => send('delete')
        },
        { type: 'separator' },
        {
          label: tr('toggleRead'),
          accelerator: 'U',
          registerAccelerator: false,
          click: () => send('toggleRead')
        },
        {
          label: tr('toggleFlag'),
          accelerator: 'S',
          registerAccelerator: false,
          click: () => send('toggleFlag')
        }
      ]
    },
    {
      label: tr('window'),
      role: 'windowMenu',
      submenu: [
        { role: 'minimize', label: tr('minimize') },
        { role: 'zoom', label: tr('zoom') },
        { type: 'separator' },
        { role: 'front', label: tr('front') }
      ]
    },
    {
      label: tr('help'),
      submenu: [
        {
          label: tr('shortcuts'),
          accelerator: 'Cmd+/',
          click: () => send('shortcuts')
        },
        {
          label: links.homepageIsUpstream ? tr('onGithub') : tr('homepage'),
          click: () => void shell.openExternal(links.homepage)
        },
        ...(links.support
          ? ([
              {
                label: tr('support'),
                click: () => void shell.openExternal(links.support!)
              }
            ] as MenuItemConstructorOptions[])
          : [])
      ]
    }
  ]

  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
