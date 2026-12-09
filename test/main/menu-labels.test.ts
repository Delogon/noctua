import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: {}, Menu: {}, shell: {} }))
vi.mock('@main/dev-mode', () => ({ isDev: false }))
vi.mock('@main/org-config', () => ({
  getOrgConfig: () => null,
  helpLinks: () => ({}),
  productName: () => 'Noctua'
}))
vi.mock('@main/db', () => ({ getSetting: () => null }))

import { menuLabel, menuLanguage } from '@main/menu'

describe('native menu language (audit E1)', () => {
  it('follows ui.language, German when unset', () => {
    expect(menuLanguage('en')).toBe('en')
    expect(menuLanguage('de')).toBe('de')
    expect(menuLanguage(null)).toBe('de')
  })

  it('has English and German labels with the product name', () => {
    expect(menuLabel('en', 'file')).toBe('File')
    expect(menuLabel('de', 'file')).toBe('Ablage')
    expect(menuLabel('en', 'quit', 'Noctua')).toBe('Quit Noctua')
    expect(menuLabel('en', 'forward')).toBe('Forward')
    expect(menuLabel('de', 'message')).toBe('E-Mail')
  })
})
