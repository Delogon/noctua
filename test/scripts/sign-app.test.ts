import { describe, it, expect, afterEach } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const SIGN_APP_SCRIPT = resolve('scripts/sign-app.py')

const MH_EXECUTE = 2
const MH_DYLIB = 6
const MH_BUNDLE = 8

function thinMachO(fileType: number): Buffer {
  const buf = Buffer.alloc(32)
  buf.writeUInt32LE(0xfeedfacf, 0) // MH_MAGIC_64
  buf.writeUInt32LE(fileType, 12)
  return buf
}

function fatMachO(fileType: number): Buffer {
  const thin = thinMachO(fileType)
  const headerSize = 32
  const buf = Buffer.alloc(headerSize + thin.length)
  buf.writeUInt32BE(0xcafebabe, 0) // FAT_MAGIC
  buf.writeUInt32BE(1, 4) // nfat_arch
  buf.writeUInt32BE(headerSize, 16) // fat_arch[0].offset
  thin.copy(buf, headerSize)
  return buf
}

function fakeJavaClass(): Buffer {
  const buf = Buffer.alloc(32)
  buf.writeUInt32BE(0xcafebabe, 0)
  // Java class major version >= 45 triggers count >= 32 guard in macho_type.
  buf.writeUInt32BE(55, 4)
  return buf
}

function writePlist(path: string, executableName: string): void {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
  <dict>
    <key>CFBundleExecutable</key>
    <string>${executableName}</string>
  </dict>
</plist>
`
  writeFileSync(path, xml, 'utf8')
}

function runPythonPlan(
  appDir: string,
  entitlementsPath: string
): {
  nested: Array<{ path: string; hasEntitlements: boolean }>
  bundles: Array<{ path: string; hasEntitlements: boolean }>
  main: { path: string; hasEntitlements: boolean }
  types: Record<string, number | null>
} {
  const script = `
import importlib.util
import json
from pathlib import Path
import sys

spec = importlib.util.spec_from_file_location('sign_app', sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

app = Path(sys.argv[2]).resolve(strict=True)
ent = Path(sys.argv[3]).resolve(strict=True)
nested, skipped, bundles, main = mod.plan(app, ent)

types = {
    'main_exe': mod.macho_type(app / 'Contents/MacOS/Noctua'),
    'noctua_fm': mod.macho_type(app / 'Contents/Resources/noctua-fm'),
    'libffmpeg': mod.macho_type(app / 'Contents/Frameworks/Electron Framework.framework/Versions/A/Libraries/libffmpeg.dylib'),
    'addon': mod.macho_type(app / 'Contents/Resources/app.asar.unpacked/node_modules/better-sqlite3-multiple-ciphers/build/Release/better_sqlite3.node'),
    'java': mod.macho_type(app / 'Contents/Resources/Test.class'),
    'text': mod.macho_type(app / 'Contents/Resources/README.txt'),
}

print(json.dumps({
    'nested': [{'path': str(p.relative_to(app)), 'hasEntitlements': e is not None} for p, e in nested],
    'bundles': [{'path': str(p.relative_to(app)), 'hasEntitlements': e is not None} for p, e in bundles],
    'main': {'path': str(main[0].relative_to(app)) if main[0] != app else '.', 'hasEntitlements': main[1] is not None},
    'types': types,
}))
`
  const out = execFileSync(
    'python3',
    ['-B', '-c', script, SIGN_APP_SCRIPT, appDir, entitlementsPath],
    {
      encoding: 'utf8'
    }
  )
  return JSON.parse(out)
}

describe('scripts/sign-app.py', () => {
  const dirs: string[] = []

  afterEach(() => {
    while (dirs.length > 0) {
      const dir = dirs.pop()
      if (dir) rmSync(dir, { recursive: true, force: true })
    }
  })

  it('plans inside-out signing and entitlements for an Electron bundle', () => {
    const root = mkdtempSync(join(tmpdir(), 'noctua-sign-plan-'))
    dirs.push(root)

    const ent = join(root, 'entitlements.plist')
    writeFileSync(ent, '<plist version="1.0"><dict/></plist>', 'utf8')

    const app = join(root, 'Noctua.app')
    mkdirSync(join(app, 'Contents/MacOS'), { recursive: true })
    writePlist(join(app, 'Contents/Info.plist'), 'Noctua')
    writeFileSync(join(app, 'Contents/MacOS/Noctua'), thinMachO(MH_EXECUTE))

    // Electron Framework with Versions/Current symlink + helper + dylib
    const fwA = join(app, 'Contents/Frameworks/Electron Framework.framework/Versions/A')
    mkdirSync(join(fwA, 'Resources'), { recursive: true })
    mkdirSync(join(fwA, 'Libraries'), { recursive: true })
    mkdirSync(join(fwA, 'Helpers'), { recursive: true })
    writePlist(join(fwA, 'Resources/Info.plist'), 'Electron Framework')
    writeFileSync(join(fwA, 'Electron Framework'), thinMachO(MH_DYLIB))
    writeFileSync(join(fwA, 'Libraries/libffmpeg.dylib'), thinMachO(MH_DYLIB))
    writeFileSync(join(fwA, 'Helpers/chrome_crashpad_handler'), thinMachO(MH_EXECUTE))
    symlinkSync('A', join(app, 'Contents/Frameworks/Electron Framework.framework/Versions/Current'))
    symlinkSync(
      'Versions/Current/Electron Framework',
      join(app, 'Contents/Frameworks/Electron Framework.framework/Electron Framework')
    )

    // Nested framework inside Electron Framework to verify innermost-first ordering
    const innerFw = join(fwA, 'Frameworks/Inner.framework')
    mkdirSync(join(innerFw, 'Resources'), { recursive: true })
    writePlist(join(innerFw, 'Resources/Info.plist'), 'Inner')
    writeFileSync(join(innerFw, 'Inner'), thinMachO(MH_DYLIB))

    // Electron Helper app bundle
    const helperApp = join(app, 'Contents/Frameworks/Noctua Helper (Renderer).app')
    mkdirSync(join(helperApp, 'Contents/MacOS'), { recursive: true })
    writePlist(join(helperApp, 'Contents/Info.plist'), 'Noctua Helper (Renderer)')
    writeFileSync(join(helperApp, 'Contents/MacOS/Noctua Helper (Renderer)'), thinMachO(MH_EXECUTE))

    // Resources: noctua-fm fat binary, unpacked native modules, non-Mach-O files
    const sqliteDir = join(
      app,
      'Contents/Resources/app.asar.unpacked/node_modules/better-sqlite3-multiple-ciphers/build/Release'
    )
    const sharpDir = join(
      app,
      'Contents/Resources/app.asar.unpacked/node_modules/@img/sharp-libvips-darwin-arm64/lib'
    )
    mkdirSync(sqliteDir, { recursive: true })
    mkdirSync(sharpDir, { recursive: true })
    writeFileSync(join(app, 'Contents/Resources/noctua-fm'), fatMachO(MH_EXECUTE))
    writeFileSync(join(sqliteDir, 'better_sqlite3.node'), thinMachO(MH_BUNDLE))
    writeFileSync(join(sharpDir, 'libvips-cpp.42.dylib'), thinMachO(MH_DYLIB))
    writeFileSync(join(app, 'Contents/Resources/Test.class'), fakeJavaClass())
    writeFileSync(join(app, 'Contents/Resources/README.txt'), 'not a binary\n', 'utf8')

    const result = runPythonPlan(app, ent)

    expect(result.types).toEqual({
      main_exe: MH_EXECUTE,
      noctua_fm: MH_EXECUTE,
      libffmpeg: MH_DYLIB,
      addon: MH_BUNDLE,
      java: null,
      text: null
    })

    expect(result.nested).toEqual([
      {
        path: 'Contents/Frameworks/Electron Framework.framework/Versions/A/Helpers/chrome_crashpad_handler',
        hasEntitlements: true
      },
      {
        path: 'Contents/Frameworks/Electron Framework.framework/Versions/A/Libraries/libffmpeg.dylib',
        hasEntitlements: false
      },
      {
        path: 'Contents/Resources/app.asar.unpacked/node_modules/@img/sharp-libvips-darwin-arm64/lib/libvips-cpp.42.dylib',
        hasEntitlements: false
      },
      {
        path: 'Contents/Resources/app.asar.unpacked/node_modules/better-sqlite3-multiple-ciphers/build/Release/better_sqlite3.node',
        hasEntitlements: false
      },
      {
        path: 'Contents/Resources/noctua-fm',
        hasEntitlements: true
      }
    ])

    expect(result.bundles).toEqual([
      {
        path: 'Contents/Frameworks/Electron Framework.framework/Versions/A/Frameworks/Inner.framework',
        hasEntitlements: false
      },
      {
        path: 'Contents/Frameworks/Electron Framework.framework',
        hasEntitlements: false
      },
      {
        path: 'Contents/Frameworks/Noctua Helper (Renderer).app',
        hasEntitlements: true
      }
    ])

    expect(result.main).toEqual({ path: '.', hasEntitlements: true })
  })

  it('aborts on unexpected nested bundles outside allowed directories', () => {
    const root = mkdtempSync(join(tmpdir(), 'noctua-sign-bad-'))
    dirs.push(root)

    const ent = join(root, 'entitlements.plist')
    writeFileSync(ent, '<plist version="1.0"><dict/></plist>', 'utf8')

    const app = join(root, 'Noctua.app')
    mkdirSync(join(app, 'Contents/MacOS'), { recursive: true })
    writePlist(join(app, 'Contents/Info.plist'), 'Noctua')
    writeFileSync(join(app, 'Contents/MacOS/Noctua'), thinMachO(MH_EXECUTE))

    mkdirSync(join(app, 'Contents/Resources/Unexpected.app/Contents/MacOS'), { recursive: true })

    expect(() => runPythonPlan(app, ent)).toThrow()
  })
})
