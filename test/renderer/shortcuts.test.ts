import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { usePaper } from '@renderer/stores/paper'
import { useComposer } from '@renderer/stores/composer'
import { STRINGS } from '@renderer/i18n/strings'
import {
  MAIL_KEYS,
  SHORTCUTS,
  SHORTCUT_GROUPS,
  formatChord,
  isCharacterChord,
  visibleChords
} from '@renderer/keyboard/shortcuts'

// UX audit C2, E2, E3: the help is generated from the keymap table, Esc leaves
// an empty reply, single-key shortcuts can be turned off.

type Handler = (event: KeyboardEvent) => void

function fakeKey(over: Partial<KeyboardEvent>): KeyboardEvent {
  return {
    key: '',
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    repeat: false,
    target: null,
    preventDefault: vi.fn(),
    ...over
  } as unknown as KeyboardEvent
}

describe('shortcut table', () => {
  it('lists every single-key mail action in the help', () => {
    const listed = new Set(SHORTCUTS.flatMap((entry) => entry.keys))
    for (const key of Object.keys(MAIL_KEYS)) expect(listed).toContain(key)
  })

  it('has a translated label for every entry and group', () => {
    for (const entry of SHORTCUTS) expect(STRINGS[entry.label]).toBeDefined()
    for (const group of SHORTCUT_GROUPS) expect(STRINGS[group.label]).toBeDefined()
    for (const entry of SHORTCUTS) {
      expect(SHORTCUT_GROUPS.map((g) => g.id)).toContain(entry.group)
      expect(entry.keys.length).toBeGreaterThan(0)
    }
  })

  it('lists the shortcuts the old help left out', () => {
    const listed = SHORTCUTS.flatMap((entry) => entry.keys)
    expect(listed).toContain('mod+n')
    expect(listed).toContain('mod+z')
    expect(listed).toContain('escape')
  })

  it('formats chords with macOS glyphs', () => {
    expect(formatChord('mod+shift+a')).toBe('⌘⇧A')
    expect(formatChord('R')).toBe('⇧R')
    expect(formatChord('j')).toBe('j')
    expect(formatChord('mod+enter')).toBe('⌘↵')
    expect(formatChord('escape')).toBe('Esc')
    expect(formatChord('mod+1…4')).toBe('⌘1…4')
  })

  it('hides character chords when single-key shortcuts are off', () => {
    expect(isCharacterChord('a')).toBe(true)
    expect(isCharacterChord('space')).toBe(true)
    expect(isCharacterChord('escape')).toBe(false)
    expect(isCharacterChord('mod+n')).toBe(false)
    const help = SHORTCUTS.find((entry) => entry.label === 'helpShowHelp')!
    expect(visibleChords(help, true)).toEqual(['?', 'mod+/'])
    expect(visibleChords(help, false)).toEqual(['mod+/'])
  })
})

describe('Keymap — single-key shortcuts setting and Esc', () => {
  let handler: Handler
  const dispatched: Array<{ type: string; detail: unknown }> = []

  beforeEach(async () => {
    dispatched.length = 0
    vi.stubGlobal('window', {
      noctua: { invoke: vi.fn().mockResolvedValue({}), on: vi.fn() },
      addEventListener: vi.fn((_type: string, fn: Handler) => {
        handler = fn
      }),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn((event: CustomEvent) => {
        dispatched.push({ type: event.type, detail: event.detail })
        return true
      })
    })
    const { installPaperKeymap } = await import('@renderer/keyboard/keymap')
    installPaperKeymap(() => [])
    usePaper.setState({
      view: 'inbox',
      mbox: 'inbox',
      paletteOpen: false,
      helpOpen: false,
      onboarding: false,
      singleKeys: true
    })
    useComposer.getState().resetComp()
  })

  afterEach(() => vi.unstubAllGlobals())

  it('dispatches every mail key from the table in the inbox', () => {
    for (const [key, binding] of Object.entries(MAIL_KEYS)) {
      dispatched.length = 0
      handler(fakeKey({ key }))
      expect(dispatched).toContainEqual({ type: 'paper:mail', detail: binding.action })
    }
  })

  it('ignores character keys when single-key shortcuts are off', () => {
    usePaper.setState({ singleKeys: false })
    for (const key of ['r', 'a', 'e', 'j', '?', 'z']) handler(fakeKey({ key }))
    expect(dispatched).toEqual([])
    expect(usePaper.getState().helpOpen).toBe(false)
  })

  it('keeps ⌘ shortcuts and the arrow keys when single-key shortcuts are off', () => {
    usePaper.setState({ singleKeys: false })
    handler(fakeKey({ key: 'ArrowDown' }))
    expect(dispatched).toContainEqual({ type: 'paper:move', detail: 1 })
    handler(fakeKey({ key: 'k', metaKey: true }))
    expect(usePaper.getState().paletteOpen).toBe(true)
  })

  it('Esc outside the editor closes an empty open reply', () => {
    useComposer.getState().setComp({ threadKey: 't1', replyAll: true })
    handler(fakeKey({ key: 'Escape' }))
    expect(dispatched).toContainEqual({ type: 'paper:mail', detail: 'escape' })
  })

  it('Esc inside the editor does not close the reply (it only blurs)', () => {
    useComposer.getState().setComp({ threadKey: 't1' })
    const editor = { tagName: 'DIV', isContentEditable: true, closest: () => ({}) }
    handler(fakeKey({ key: 'Escape', target: editor as unknown as EventTarget }))
    expect(dispatched).toEqual([])
  })

  it('Esc keeps a reply that has text', () => {
    useComposer.getState().setComp({ threadKey: 't1', text: 'Hallo' })
    handler(fakeKey({ key: 'Escape' }))
    expect(dispatched).toEqual([])
  })
})
