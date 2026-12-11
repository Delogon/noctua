# End-to-end task suite

Drives the real Electron app with Playwright through every user-facing action: onboarding,
accounts, inbox, compose, reply and forward, attachments, calendar, tasks, OpenPGP and S/MIME,
app lock, AI under each provider setup, settings, keyboard shortcuts, window and text sizes.

It is a manual, local job. It is not part of `pnpm test` and does not run in CI.

```bash
pnpm e2e                      # build, then run everything
pnpm e2e compose calendar     # only some spec files
pnpm e2e -g "forward"         # only tests whose title matches
E2E_SKIP_BUILD=1 pnpm e2e     # reuse the last build in out/ (built with NOCTUA_BUILD_DEV_HARNESS=1)
E2E_WORKERS=4 pnpm e2e        # more apps in parallel (default 2)
pnpm e2e:report               # open the HTML report
```

After a run, `e2e-report/failures.md` lists each failed task with its first error line and a
screenshot of every open window at the moment it failed. The full Playwright report is in
`e2e-report/`, traces and screenshots in `e2e-results/`. Both folders are git-ignored.

On Linux without a display the runner wraps itself in `xvfb-run`, `dbus-run-session` and
`scripts/with-keyring.sh` (safeStorage needs a keyring). On macOS it uses the same dev app
bundle as `pnpm dev`.

## No real servers, no real data

Every server the app talks to is a local stub on 127.0.0.1 with synthetic data, started per test:

| Stub        | File                   | What it is                                                                                                                       |
| ----------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| IMAP + SMTP | `stubs/mail-server.ts` | `hoodiecrow-imap` (in-memory, STARTTLS with the test certificate) and `smtp-server`; sent mail is parsed and kept for assertions |
| CalDAV      | `stubs/caldav.ts`      | `test/helpers/fake-caldav.ts` behind a real HTTP server with Basic auth and discovery                                            |
| LLM         | `stubs/llm.ts`         | OpenAI-compatible and Ollama endpoints, streaming and JSON, with a canned reply                                                  |

Profiles (`support/app.ts`): `demo` uses the dev demo seed (`NOCTUA_DEMO_SEED=1`, offline
mailbox, no sync), `onboarding` stops at step 2, `fresh` is an empty profile. The demo seed takes
two dev-only switches for the suite: `NOCTUA_DEMO_SMTP=host:port` points the demo account at the
SMTP stub, and `NOCTUA_DEMO_AI=default|none|ollama|openrouter-nokey|custom` (with
`NOCTUA_DEMO_AI_URL`) sets up the AI providers. Each app gets its own temporary user data folder,
which is deleted afterwards.

## Writing a task

- One test per user action, named after what the person does and what should happen.
- Assert on what the person sees (role, label, text) and, where it matters, on what reached the
  server: `mail.sent`, `mail.mailbox('Sent')`, `caldav.requests`, `llm.chats()`.
- Use `expectReachable` for anything the person must be able to click: it scrolls with the mouse
  wheel like a person, so a button inside a container that cannot scroll counts as unreachable.
- A test that fails because the app is wrong stays failing until the app is fixed. Do not loosen
  the assertion to make it pass.
