# Company Edition: organization config

The upstream build and a company variant come from the same codebase, without a fork. The
difference is **one optional JSON file** that is embedded into the main bundle at build time.
Without the file the app behaves byte for byte like upstream.

## Company build in four steps

1. Copy and adapt the template:
   `cp build/org-config.example.json build/org-config.json`
   (`build/org-config.json` is gitignored; any other path works via
   `NOCTUA_ORG_CONFIG=/path/to/org-config.json`.)
2. Build: `pnpm build:mac` (or `build:win` / `build:linux` / `build:unpack`).
   `electron-vite build` validates the file against the zod schema
   (`src/shared/org-config.ts`) and **stops on errors** (unknown fields and typos included).
   `electron-builder.config.mjs` reads `productName`, `appId` and `executableName` from the
   same file.
3. Sign and notarize via environment variables (`CSC_NAME` / `CSC_LINK`, `APPLE_*`), see the
   README section "Signing & notarization". The company `appId` needs a matching
   provisioning/Developer ID certificate of the company.
4. Provide an update source (see `updates`).

The configuration lives **inside** the bundle and is never read from disk at runtime: users
cannot redirect it with a file. Changing it requires a new build.

A Company Edition gets its own data folder and Safe Storage key (derived from `executableName`,
else `productName`, else `appId`; upstream: `noctua-prod`). Both editions can therefore be
installed side by side without sharing a database.

## Fields

All fields are optional. Unknown fields are an error.

| Field                      | Type                              | Effect                                                                                                                                   |
| -------------------------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `productName`              | string (≤ 60)                     | Display name: window title, app menu, About dialog, bundle name, TCC texts. Default `Noctua`.                                            |
| `appId`                    | reverse DNS                       | Bundle ID / AppUserModelId. Default `de.timsigl.noctua`.                                                                                 |
| `executableName`           | string                            | File name of the executable.                                                                                                             |
| `updates`                  | see below                         | Update source. Default: GitHub `Schereo/noctua`.                                                                                         |
| `links`                    | `{ homepage?, support? }` (https) | Help menu: "Homepage" replaces "Noctua on GitHub"; `support` adds "Support". The homepage is also the link when the update check is off. |
| `defaults`                 | see below                         | Presets that only apply as long as the user has not chosen anything.                                                                     |
| `aiProfiles`               | list                              | AI profiles provided by the organization (managed).                                                                                      |
| `oauth`                    | `{ google?, microsoft? }`         | Own OAuth clients instead of the Thunderbird defaults.                                                                                   |
| `hideOpenRouterOnboarding` | boolean                           | Onboarding step 3 shows the organization's profiles instead of the AI choice (local server / Apple / cloud / skip).                      |
| `encryption`               | see below                         | OpenPGP presets, own keyserver, "encrypt or don't send".                                                                                 |
| `security`                 | see below                         | Spam/phishing rules: own protected brands and trusted domains.                                                                           |

### `updates`

In `github` mode a signed, packaged macOS build updates itself: it downloads the new release
in the background and offers "Restart to update" (it also installs on the next quit). This needs
the release to carry `latest-mac.yml` and the zip of the notarized app, as published by
`.github/workflows/release.yml`, and the update must be signed with the same Developer ID as the
installed app. Dev builds and `url` mode only show a notice with a link.

```jsonc
{ "mode": "github", "repo": "owner/name" }                       // GitHub releases (anonymous)
{ "mode": "url", "url": "https://updates.example.com/latest.json" } // own JSON
{ "mode": "off" }                                                 // never check, not even manually
```

File format in `url` mode:

```json
{ "version": "1.4.0", "url": "https://updates.example.com/Acme-1.4.0.dmg", "notes": "optional" }
```

`url` must be `https://`. Local only (Settings → Intelligence) and "Check for updates
automatically" (Settings → Privacy & security) apply regardless of the mode: automatic checks are
skipped, "Check for updates" in the settings and the app menu still works, except with `off`
(which also hides the menu item).

### `defaults`

Set at startup **only if the key does not exist yet**; user choices are never overwritten.

| Field                     | Values                                                   | Setting                                                  |
| ------------------------- | -------------------------------------------------------- | -------------------------------------------------------- |
| `localOnly`               | boolean                                                  | `privacy.localOnly`                                      |
| `remoteImagesDefault`     | `block` (upstream) / `allow`                             | `mail.remoteImagesDefault` (`0`/`1`)                     |
| `language`                | `de` / `en` / `auto` (system language: de, otherwise en) | `ui.language`                                            |
| `aiEnabledForNewAccounts` | boolean                                                  | `ai_enabled` for new accounts (applies at creation time) |

### `aiProfiles`

```json
{
  "id": "acme-llm",
  "name": "Acme LLM",
  "baseUrl": "https://llm.example.com/v1",
  "apiStyle": "chat",
  "isLocal": false,
  "tasks": {
    "triage": "small-model",
    "draft": "large-model",
    "stt": "whisper-1",
    "decision": "clef-flash"
  }
}
```

- `id`: `a-z0-9_-`, at most 40 characters, unique; `openrouter` and `apple` are reserved.
- Missing profiles are created at startup (database column `ai_profiles.managed = 1`,
  migration 027). Existing managed profiles are kept in sync with the configuration (a new URL
  in the next build takes effect). A user's own profile with the same ID stays untouched.
- **In the UI**, name, URL, API style and the local flag are locked, the profile carries the
  label ORGANIZATION and cannot be deleted. Only the API key stays editable (it lives in the
  vault, never in the configuration).
- `tasks` (task → model) is assigned **only when the profile is first created**. Later changes
  by the user are kept.
- `tasks.decision` assigns a **decision model** (Ollama System One, e.g. `clef-flash`, see
  `docs/DECISIONS.md`). The profile must be an Ollama server (≥ 0.35), not OpenRouter.
- `isLocal` controls "Local only": external profiles are blocked there.

### `oauth`

```json
{
  "google": { "clientId": "…apps.googleusercontent.com", "clientSecret": "optional" },
  "microsoft": { "clientId": "00000000-0000-0000-0000-000000000000" }
}
```

Precedence: explicit main-process setting (`google.clientId`, `ms.clientId`, as before only
reachable in main) > organization config > Thunderbird default. An organization Google client
**never** gets the Thunderbird secret; without `clientSecret` none is sent (public installed-app
client with PKCE). Note: the `clientSecret` sits in the bundle and is therefore not
confidential, as with any desktop app.

Microsoft keeps using the `common` authority; tenant-specific authorities are not part of this
configuration.

### `security`

```json
{
  "brands": { "acme": ["acme.com", "acme-mail.net"] },
  "trustedDomains": ["partner-tools.example"]
}
```

- `brands`: additional protected brands (one word, lowercase letters/digits, 3–30 characters)
  with their official domains, e.g. your own company name. A display name "ACME IT-Support" from
  a foreign domain, from a freemail account or from a look-alike domain ("acrne.com") then counts
  as a warning sign, like the built-in brands (PayPal, Sparkasse, DHL …). At most 50 brands with
  20 domains each; built-in brands stay.
- `trustedDomains`: domains (subdomains included) whose senders and link targets never count as
  impersonation or link deception, e.g. your own tools or a service provider's tracking
  domains. Content signals (spam wording, dangerous attachments) still apply.

### `encryption`

```json
{
  "encryptByDefault": true,
  "autocrypt": true,
  "keyLookup": "wkd+keyserver",
  "keyserver": "keys.acme.example",
  "postQuantum": true,
  "aiPolicy": "local",
  "requireEncryption": false,
  "enforce": false
}
```

- `encryptByDefault`, `autocrypt`, `keyLookup` (`wkd+keyserver` | `wkd` | `off`), `postQuantum`,
  `aiPolicy` (`local` | `off` | `all`): presets for the matching rows in Settings → Encryption.
- `keyserver`: host name of your own keyserver with the VKS API (`/vks/v1/by-email/…`, as served
  by Hagrid, the software behind keys.openpgp.org). Replaces keys.openpgp.org for key lookup and
  in the network list. Only asked when `keyLookup` is `wkd+keyserver`, never under Local only.
- `requireEncryption`: email that cannot be encrypted is not sent. The composer offers no "Send
  unencrypted" and names who has no key. Calendar replies (iMIP) are exempt so invitations can
  still be answered. Implies `encryptByDefault`.
- `enforce`: without it the presets are defaults (applied once, the user may change them). With
  it they are fixed: re-applied at every start, shown as "set by your organization" and refused
  by `settings:set`.

## Transparency: network connections

Tech page → section 11 lists live what the app talks to: mail servers per account, OAuth
providers in use, AI profiles (name, host, local/external, tasks), the update source (or "off"),
the search model download (on demand/cached) and whether Local only is on. The list is computed
from accounts, profiles and configuration.

## Deliberately not included

- **MDM / managed preferences:** not connected. `getOrgConfig()` in `src/main/org-config.ts` is
  the only place that reads the configuration; an additional source (e.g. `NSUserDefaults` /
  configuration profile) can be merged with the embedded configuration there without changing
  callers.
- **Full rebranding of the UI:** `productName` applies to the window title, menu, About dialog
  and bundle. The "Noctua" wordmark in the masthead and UI copy (i18n) stay unchanged; icons
  (`build/icon.*`) are swapped in the build directory.
