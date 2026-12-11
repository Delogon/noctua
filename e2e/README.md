# End-to-end task suite

Drives the real Electron app with Playwright through every user-facing action: onboarding,
accounts, inbox, compose, reply and forward, attachments, calendar, tasks, OpenPGP and S/MIME,
app lock, AI under each provider setup, settings, keyboard shortcuts, window and text sizes.

It is a manual, local job. It is not part of `pnpm test` and does not run in CI.

```bash
pnpm e2e                      # build, then run everything
pnpm e2e compose calendar     # only some spec files
pnpm e2e -g "forward"         # only tests whose title matches
E2E_SKIP_BUILD=1 pnpm e2e     # reuse the last build in out/
E2E_WORKERS=4 pnpm e2e        # more apps in parallel (default 2)
pnpm e2e:report               # open the HTML report
```

After a run, `e2e-report/failures.md` lists each failed task with its first error line and a
screenshot of every open window at the moment it failed. The full Playwright report is in
`e2e-report/`, traces and screenshots in `e2e-results/`. Both folders are git-ignored.

On Linux without a display the runner wraps itself in `xvfb-run`, `dbus-run-session` and
`scripts/with-keyring.sh` (safeStorage needs a keyring). On macOS it uses the same dev app
bundle as `pnpm dev`.

## No test data in the app, no real data in the tests

The suite runs against the same build as a release (`electron-vite build`, no dev harness). The
app contains no test data: every task generates its data in local stub servers on 127.0.0.1, and
the app syncs it like a real account.

| Stub        | File                   | What it is                                                                                                                       |
| ----------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| IMAP + SMTP | `stubs/mail-server.ts` | `hoodiecrow-imap` (in-memory, STARTTLS with the test certificate) and `smtp-server`; sent mail is parsed and kept for assertions |
| CalDAV      | `stubs/caldav.ts`      | `test/helpers/fake-caldav.ts` behind a real HTTP server with Basic auth and discovery                                            |
| LLM         | `stubs/llm.ts`         | OpenAI-compatible and Ollama endpoints, streaming and JSON; answers triage from the world, everything else with a canned reply   |

`fixtures/world.ts` describes the synthetic world: one person's mailbox (newsletter, invitation,
a mail with a PDF, a phishing sample, a thread, shipping and CI notices), calendars with events,
a task list, and what the model answers about each mail. Mail marked `arrivesLater` is delivered
after the account is set up, because the app only turns new mail into tasks.

Profiles (`support/app.ts`):

- `world` (default) starts the stub servers with the world, then sets the app up through its own
  IPC the way a person would: AI provider (`ai`: `default`, `none`, `ollama`, `openrouter-nokey`,
  `custom`), IMAP account, calendar account and task list. The test gets the servers as `world`
  (`world.mail.sent`, `world.mail.mailbox('Sent')`, `world.caldav`, `world.llm`).
- `fresh` is an empty profile that starts at onboarding step 1.

Each app gets its own temporary user data folder, which is deleted afterwards.

`test/dev/synthetic-data.test.ts` (part of `pnpm test`) fails if the world, the stubs or the dev
demo data contain an address or link outside the reserved test domains (.example, .test, …) or a
sender named after a real company.

## Writing a task

- One test per user action, named after what the person does and what should happen.
- Assert on what the person sees (role, label, text) and, where it matters, on what reached the
  server: `world.mail.sent`, `world.mail.mailbox('Sent')`, `world.caldav.requests`,
  `world.llm.chats()`.
- Use `expectReachable` for anything the person must be able to click: it scrolls with the mouse
  wheel like a person, so a button inside a container that cannot scroll counts as unreachable.
- A test that fails because the app is wrong stays failing until the app is fixed. Do not loosen
  the assertion to make it pass.
