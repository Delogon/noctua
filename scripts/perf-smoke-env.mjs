const inheritedKeys = [
  'PATH',
  'HOME',
  'TMPDIR',
  'TMP',
  'TEMP',
  'USERPROFILE',
  'SystemRoot',
  'DISPLAY',
  'WAYLAND_DISPLAY',
  'XDG_RUNTIME_DIR',
  'XAUTHORITY',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TZ'
]

/** Copy only OS, session and locale settings needed for an Electron launch. */
export function buildScrubbedSmokeEnv(baseEnv, smokeVars = {}) {
  const env = {}
  for (const key of inheritedKeys) {
    const value = baseEnv[key]
    if (value !== undefined) env[key] = value
  }
  return { ...env, ...smokeVars }
}
