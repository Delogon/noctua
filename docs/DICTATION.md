# On-device dictation (macOS speech recognition)

## How it works

The renderer still records and delivers WAV. Instead of transcribing via OpenRouter, the main
process can hand the recording to the Swift helper `noctua-fm` (native/fm-helper):

1. `transcribeWithApple(wav, 'wav', locale)` (src/main/ai/apple-speech.ts) writes the WAV to
   `app.getPath('temp')` (`noctua-stt-<random>.wav`, mode 0600) and deletes it in `finally`,
   also on error or timeout.
2. The helper runs as a one-shot process: `noctua-fm transcribe <wav> <locale>`. No serve mode:
   dictations are rare and long, one process per dictation can be killed hard on timeout
   (180 s, SIGKILL), and speech should also work without Apple Intelligence enabled (the FM
   serve mode aborts there). A single binary (`noctua-fm`) is kept on purpose: one signing/bundle
   artifact, one build script.
3. Engine: `SpeechAnalyzer` + `SpeechTranscriber` (macOS 26, on-device). If the locale is not
   supported there, it falls back to `SFSpeechRecognizer` with
   `requiresOnDeviceRecognition = true`, and only if `supportsOnDeviceRecognition`. Server
   recognition is never used.
4. Response: one JSON line `{"ok":true,"text":…}` or
   `{"ok":false,"error":"unavailable|assets-missing|permission-denied|failed"}`. TypeScript
   throws `AppleSpeechError` with a `code` (additionally `timeout`, `helper-missing`).

Other modes: `stt-check <locale>` (availability, without download or dialog) and
`stt-install <locale>` (download the language pack, see below).

## Requirements

- macOS 26 (Tahoe), Apple silicon recommended. The helper is only built with the macOS 26 SDK
  (`pnpm build:fm`); without it `isAppleSpeechAvailable()` reports `helper-missing`.
- Language pack for the locale. `SpeechTranscriber` uses system-managed assets
  (`AssetInventory`). `transcribe` never downloads on its own and reports `assets-missing`; the
  UI should then offer `ensureAppleSpeechAssets(locale)` ("Download language pack"). That is the
  only path with network access, and it is handled by the system (not by Noctua). After that
  everything runs offline.
- Locale from `ui.language`: `appleSpeechLocale('de' | 'en' | 'auto')` → `de-DE` / `en-US`.

## Permissions

- `NSSpeechRecognitionUsageDescription` is set in `electron-builder.config.mjs`
  (`mac.extendInfo`) and also embedded as an Info.plist in the helper
  (`native/fm-helper/Info.plist`, via `-sectcreate __TEXT __info_plist`). For child processes
  macOS attributes the request to the responsible process (the app); the embedding is a
  safeguard for the helper as a Mach-O binary.
- The system dialog "Speech Recognition" appears on the first SFSpeech fallback
  (`ensureSpeechAuthorization`). Whether `SpeechAnalyzer` needs a TCC grant at all has to be
  checked on a Mac. Denied → `permission-denied` (System Settings > Privacy > Speech
  Recognition).
- `NSMicrophoneUsageDescription` was added, since the renderer records via getUserMedia (it was
  not set before).
- Entitlements: unchanged. No sandbox, no network entitlement, no audio-input entitlement for
  the helper (it only reads a file).

## Wiring into the STT choice (orchestrator)

Pseudo-profile `apple` next to the provider profiles:

```ts
// Choosing the STT task
if (profile === 'apple') {
  const locale = appleSpeechLocale(settings.get('ui.language'))
  const state = await isAppleSpeechAvailable(locale)
  if (!state.available) {
    if (state.reason === 'assets-missing') {
      // UI: "Download language pack" → await ensureAppleSpeechAssets(locale)
    }
    throw new Error(`Apple dictation not available: ${state.reason}`) // or fall back to a cloud profile
  }
  return transcribeWithApple(wavBuffer, 'wav', locale)
}
```

Notes: the Apple path needs WAV (convert MP3 audio to WAV first, or stay on the cloud path).
`isAppleSpeechAvailable` starts a process, so cache the result (like `appleFmStatus`, 60 s). The
Apple path costs nothing and needs no API key.

## To check on a Mac

- `pnpm build:fm` compiles (speech.swift against the macOS 26 SDK; API names
  `AssetInventory.status`, `analyzeSequence`, `finalizeAndFinish(through:)`).
- `noctua-fm stt-check de-DE`, `stt-install de-DE`, `transcribe x.wav de-DE`.
- TCC dialog and usage text in the packaged build, behavior when denied.
- The signed helper in `Contents/Resources` runs (hardened runtime).
- A 2-minute dictation: duration and quality.
