# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- **Email as a second factor.** Opt in to emailed two-factor codes through the configured EmDash email provider.
- **Administrator 2FA policy.** Require authenticator enrollment and verification when administrators sign in through Better Auth, including passwordless sign-ins.

## [0.18.1] - 2026-12-31

### Fixed
- Declare `react-aria` (^3.54) and `react-aria-components` (^1.23) as dependencies. `@heroui/react` 3.2.9 needs them as
  peers, and a site that had older copies installed failed to build with `failed to resolve import "react-aria-components/Sheet"`.

## [0.18.0] - 2026-12-31

### Added
- **Headless auth provider.** Set `betterAuthProvider({ ui: "none" })` to use site-owned auth pages with the existing Better Auth API, storage, and EmDash session bridge.
- **Operator UI only in EmDash admin** (`operatorAdminInEmdashAdmin` setting, off by
  default). When enabled, public `/admin` and `/audit-log` return 404, the public
  account dashboard hides Administration, and staff use
  `/_emdash/better-auth/users` and `/_emdash/better-auth/audit-log` instead (same
  gates: signed in, EmDash role ≥ 50, feature flags). Closes #50.
- **Server extension API** — `betterAuthServerExtension(module)` for runtime Better Auth plugins and model routes, with build-time provider storage declarations; exports `setUserPremium()` for non-Stripe billing ([#22](https://github.com/theweekendprojects/emdash-better-auth/issues/22)).
- **Account menu fragment** — Better Auth settings toggle (default off) registers a `page:fragments` control on public pages with a client-side `/api/auth/get-session` check ([#9](https://github.com/theweekendprojects/emdash-better-auth/issues/9)).
- **`betterAuthOrganizationProfile(module)`** — register a per-site factory module that returns extra
  `organization()` plugin options and optional UI role labels, without patching the package. Product
  hooks and custom roles live in the factory; the plugin wires invitation email through EmDash's
  `runtime.email` when organizations are enabled ([#45](https://github.com/theweekendprojects/emdash-better-auth/issues/45),
  [#46](https://github.com/theweekendprojects/emdash-better-auth/issues/46)).
## [0.17.2] - 2026-12-31

### Fixed
- Explain Better Auth user-management permission denials to EmDash administrators and document how an authorized administrator can grant access, without changing existing roles.

## [0.17.1] - 2026-11-23
### Added
- **Premium switch on the admin user sheet.** Admins can set `premium` on a user from the Users admin
  page. Users still cannot set it on their own profile (`input: false`).
### Fixed
- **Admin Roles default.** A user with no role showed the site's default role in the admin sheet, and
  saving wrote that default onto them. The field now starts empty, and save sends a role only when one
  is picked (`src/ui-patches.ts`, Better Auth UI admin build).
- **Admin edits of a user who already has a username.** Better Auth 1.7.25 checked the handle against the
  admin's own id, so saving any user with a username failed with `USERNAME_IS_ALREADY_TAKEN`. An unchanged
  handle is now dropped from admin updates (`src/auth.ts`). Renames and taken-handle checks are unchanged.
### Changed
- **Tested against EmDash 1.6.0.** Dev dependency `emdash` moved from `1.4.0` to `1.6.0`. The
  `getAuthProviderStorage`, `withEmDashRuntime`, `getPluginSettings` and `SchemaRegistry` imports this
  plugin uses are unchanged in 1.6. Sign-up, sign-in, session, organization create and per-site
  provisioning were run end to end on a 1.6 staging site. No runtime dependency changed.

## [0.17.0] - 2026-11-15

### Changed
- **Dependency pins refreshed and automated (issue #26).** The Better Auth UI packages
  (`@better-auth-ui/{core,heroui,react}`) moved off the exact `1.7.19` pin to `~1.7.34`, and the
  Better Auth family (`better-auth` + every `@better-auth/*`) was unified from mixed `^1.7.2`/`^1.7.7`
  ranges to `~1.7.25`. Tilde ranges let patch releases flow into consuming sites without a plugin
  release, while a new minor still requires review (the `src/ui-patches.ts` regex patch targets the
  BA-UI build output). The families are kept in lockstep because each is released together and mixing
  minors can fail at runtime.
- **`@better-auth-ui/core` is a peer dependency, not a bundled dependency.** The unreleased Better Auth UI
  bump (#26) bundled its own copy of core, so a site that also pinned core got two copies and failed at
  sign-in (`Cannot read properties of undefined (reading 'generic')`). Sites now install one core themselves,
  and the plugin's UI packages share it. Consumers must add `@better-auth-ui/core` (`~1.7.34`) to their own
  dependencies.
- **Auth styles are precompiled; sites no longer need Tailwind (issue #24).** `pnpm run build:css` compiles
  `src/ui/auth.css` into `dist/auth.css`, shipped as `emdash-better-auth/auth.css` and generated on `prepack`.
  The `tailwindcss` peer dependency and the `@tailwindcss/vite` setup step are removed from the README. The
  Inter webfont is now imported by the auth islands, because a precompiled file cannot rewrite the font URLs.
  Sites that already use Tailwind are unaffected. Custom Better Auth UI plugins whose classes this package does
  not scan may need their own Tailwind step.
- **Removed the unused `@tanstack/react-pacer` dependency.** Nothing in the package imported it.

### Added
- **`getAuthSession(Astro)` helper (issue #23).** Exported from `emdash-better-auth/route`. Returns the
  Better Auth `{ user, session }` for the request, or `null` when signed out, so app code can read
  `session.activeOrganizationId` for tenant-scoped data. `getAuthUser` now delegates to it with no
  behaviour change.
- **Dependabot + CI.** `.github/dependabot.yml` opens one grouped weekly PR per family (`better-auth-ui`,
  `better-auth`) with a 3-day cooldown, plus GitHub Actions updates. `.github/workflows/ci.yml` runs the
  self-checks on every push/PR (including Dependabot's); the Better Auth UI patch self-check
  (`scripts/ui-patches.selfcheck.ts`) loads the *installed* BA-UI build, so a bump that breaks the
  `ORG_PROFILE_RESET` patch fails in the PR instead of silently in a consuming site. New
  `selfcheck:native` / `selfcheck:all` npm scripts run the native-TS self-checks.
- **Committed `pnpm-lock.yaml` (issue #26, addition 3).** The repo now standardizes on pnpm
  (`packageManager: pnpm@10.34.5`), so CI, Dependabot and contributors resolve a byte-identical,
  integrity-hashed dependency tree. CI installs with `pnpm install --frozen-lockfile`. An `engines`
  floor of Node `>=22.18` is declared — the native-TS self-checks run `.ts` directly and need it.
  The lockfile is not published (it is outside the `files` allowlist).

## [0.16.0] - 2026-10-16
### Added
- **Metadata-driven entitlements wired into the Stripe subscription lifecycle.** The stripe plugin's
  `onSubscriptionComplete` / `onSubscriptionCreated` / `onSubscriptionUpdate` hooks now parse the
  entitlement keys from the Stripe PRICE metadata (per-plan) and SUBSCRIPTION metadata (per-customer
  override), merge them (sub wins), and stash the result on the user's `data.planEntitlements`;
  `onSubscriptionCancel` / `onSubscriptionDeleted` clear it. A host reads `planEntitlements` at
  request time with no Stripe call. Reuses the plugin's own subscription tracking + the Better Auth
  UI billing tab — this is only the thin metadata→user bridge. `planEntitlements` added to the
  adapter's users.data field set. The webhook path itself is verified by a clean consuming-site
  build; live behaviour needs Stripe test keys + a configured price.
### Added
- **Generic plan-entitlements parser.** `parsePlanEntitlements(metadata)` reads a known set of
  numeric keys from Stripe metadata (`sitesPerUser`, `mediaBytesPerSite`, `maxEntriesPerSite`,
  `customDomains`, `aiCredits`), coercing strings to validated non-negative integers and ignoring
  unknown keys. `mergeEntitlements(plan, sub)` lets a per-subscription value override the per-plan
  default. This is the foundation for driving platform packages entirely from Stripe metadata —
  adding a future entitlement is one line here, then a new plan/value is metadata-only, no deploy.
  Pure + self-checked. (The webhook that stashes these on the user + the AI-credit meter come with
  the live Stripe wiring.)

## [0.15.1] - 2026-10-16
### Changed
- **Plan catalog trimmed to Pro + Enterprise, Pro gains a 7-day trial.** The ladder is now Free
  (no subscription) → Pro ($20/mo, `trialDays: 7`, 3 sites / 10 GB) → Enterprise (contact-us; a high
  built-in ceiling, with the real per-customer caps coming from the metadata on a manually-created
  Stripe subscription). Dropped the Business/Agency tiers. See
  `emdash-plan/product/better-auth-stripe-features.md` for the metadata-driven plan design.

## [0.15.0] - 2026-10-16
### Added
- **Subscription plan ladder with per-plan limits.** The billing catalog now ships four tiers — Pro, Business,
  Agency, Enterprise — each with a `limits` object (`sitesPerUser`, `mediaBytesPerSite`) that is carried
  through to the Stripe plan shape so a hosting product can map a subscription to how many sites / how much
  storage a customer gets. New `planLimits(planId)` helper and `FREE_PLAN_LIMITS` baseline (the no-subscription
  tier), exported from the new `emdash-better-auth/billing` entry point. The plugin never enforces these itself
  (it has no concept of "sites"); it only carries the numbers for a host to read.

## [0.14.1] - 2026-10-16
### Fixed
- **Sign-up page rendered blank when terms acceptance was enabled.** The 0.14.0 terms checkbox was passed
  to Better Auth UI as an object, but `additionalFields` is an array of field configs — the mismatch threw
  "object is not iterable" during SSR and the auth island never mounted. Pass the correct array shape
  (`[{ name, type, inputType, label, required, signUp, render }]`), with a `render` that keeps the terms /
  privacy links clickable. Verified live: the checkbox renders and a blocked signup shows the error toast.

## [0.14.0] - 2026-10-16
### Added
- **Email hygiene at sign-up (issue #27).** Three new admin toggles, all off by default, each with its own
  help text:
  - **Collapse Gmail dot/plus aliases** (`emailDedupeEnabled`): treats `j.doe+tag@gmail.com` and
    `jdoe@gmail.com` as one person so a single mailbox can't open several accounts. Dots are stripped only
    for `gmail.com`/`googlemail.com` (and the two are folded together); a `+tag` suffix is stripped for
    Gmail, Outlook/Hotmail/Live, Fastmail and Proton. The real address is still used for login and email —
    only the uniqueness check uses the normalized key. A matching new sign-up is refused with a clear
    "already registered (ignoring dots and +tags)" message.
  - **Block disposable email** (`blockDisposableEmail`): rejects sign-ups from ~9,900 known throwaway
    providers (Mailinator, Guerrilla Mail, …) with a clear "use a permanent email" message. The blocklist
    ships as a separate tree-shakeable data module, pulled in only when the toggle is on.
  - **Allowlist** (`emailAllowlist`): comma/newline domains that override the disposable block, for privacy
    relays the operator trusts.
- **Terms-of-service acceptance** (`termsRequired`, off by default). Shows a required "I agree to the terms"
  checkbox on the sign-up form (linking to the configurable `termsUrl` / `privacyUrl`) and stores proof —
  `termsAcceptedAt` + `termsVersion` — on the user. Sign-up is refused until it's ticked, enforced
  server-side on `/sign-up/email` as well as in the UI.

## [0.13.3] - 2026-10-16
### Added
- **Username on/off switch.** The username plugin was the one Better Auth plugin with no toggle — a hard
  rule here is that every one must be switchable. New `usernameEnabled` setting (admin toggle, default on
  so existing sites are unchanged). Off: no username field on sign-up or in account settings, username
  sign-in is not registered, and a password sign-up no longer requires a username. Wired through the
  server, client, all three UI views (auth / account / audit log) and the create-user hook.

## [0.13.2] - 2026-10-16
### Fixed
- **Bot protection broke every attempt after the first.** A failed sign-up or sign-in (taken username, wrong
  password, ...) left every later attempt on the same page failing with "Missing CAPTCHA response" until a
  reload. A Turnstile token is single-use and is spent even by a rejected request; our own widget + fetch
  wrapper never reset it. Replaced with Better Auth UI's official `captchaPlugin` (the documented standard):
  the forms send the token and reset the widget after a failed submit.
- The captcha now also covers `/sign-in/username` (the username plugin is always on, so a bot could
  previously skip the check by signing in with a username).
- The Turnstile widget no longer appears on the magic-link and e-mail-code pages, whose requests the server
  never verified (it was friction with no protection).
- The widget is now part of the form (above the submit button) instead of sitting below it.

## [0.13.1] - 2026-10-15
### Fixed
- The Turnstile widget now follows the page theme (dark/light/auto) instead of always rendering light.

## [0.13.0] - 2026-10-14
### Added
- **Bot protection on the auth pages (Cloudflare Turnstile).** New setting "Bot protection on auth pages" plus a public site
  key and a secret key (under Edit secrets), or the `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET` env vars. When on, Better Auth's
  `captcha` plugin verifies a Turnstile token on sign-up, email sign-in and password reset; the auth UI renders the widget and
  sends the token as `x-captcha-response`. The check only activates when both keys are set, so it is off by default. Free.
- **Sign-in page image.** New "Sign-in page image" setting puts a background photo behind the brand panel on the
  sign-in / sign-up pages (desktop), with a dark overlay so the text stays readable; blank falls back to the accent
  gradient. The panel is hidden on small screens, so it is a desktop enhancement.
### Changed
- **Admin sidebar spacing copied from the source template**: 44px rows, `gap-6`/`mt-9` between groups, `gap-2` within a
  group, `py-6` wrapper — the roomier look of the original.
### Fixed
- **Tall dialogs (e.g. admin "Create user") now scroll** instead of being clipped on short screens, so the submit button is
  always reachable.
- **Removed the redundant "Add User" button on the read-only Users page.** Creating a user lives on the admin "User
  management" page.

## [0.12.2] - 2026-10-12
### Fixed
- RSS and sitemap items whose link has a doubled slash (`https://site//posts/a`, from a feed that joins a base URL ending in `/`)
  were not recognised, so protected entries stayed in the feed. Paths are now matched with repeated slashes collapsed.

## [0.12.1] - 2026-10-12
### Fixed
- **Content access did nothing on sites whose collections have no URL pattern** (many themes route by file, so EmDash has no pattern
  stored). Such collections are now matched as `/<collection>/<slug>`, and the "Add the Access field" button also covers them. If
  your theme uses other addresses, set the URL pattern on the content type.

## [0.12.0] - 2026-10-12
### Added
- **Account dashboard.** `/account/*`, `/admin`, `/organization` and `/audit-log` now render one sidebar app (HeroUI v3, ported
  from the nextui-dashboard-template layout) with Home (cards, statistics, latest users), Users (search, add, CSV, delete),
  Sessions & activity (devices, IPs, sign-in history), and separate pages for Security, API keys, Connected apps and OAuth
  clients. The menu follows the enabled features and the user's role (subscriber, staff, admin). Loading states are skeletons.
- **Members-only and premium content.** An `access` select field (`public` / `members` / `premium`) and a `premium` user
  flag. New `betterAuthAccess()` Astro integration (`emdash-better-auth/access-integration`) adds middleware that gates entry
  pages (sign-in redirect, 403 paywall), and filters the search API, RSS and sitemaps, with no theme edits. Theme helpers
  `gateEntry`, `filterEntries`, `isLocked` in `emdash-better-auth/access`.
- **Settings:** *Members-only and premium content* (default on), *Require sign-in to view the site* (intranet mode: redirects
  pages, `401` for search and uploaded files; default off), *Let users delete their own account* (default off), *Sessions kept
  per user* (default 25). A button **Add the Access field to my content types**.
- Sign-in page offers passkey, magic link and email code when those features are on.
### Changed
- Email codes and magic-link tokens are stored hashed.
- The client IP comes from `cf-connecting-ip` first (it was always empty behind Cloudflare).
- New dependency `@fontsource-variable/inter`; the large charting dependency was not adopted (a small SVG chart is used).
### Fixed
- **Saving the settings page could silently turn off email verification and sign-ups.** Toggles that are on by default
  (Allow new sign-ups, Require email verification, re-send on sign-in, auto sign-in) showed OFF while nothing was saved, and
  the first Save wrote that "off" to the database. The page now shows the effective value (saved value, else the built-in
  default). If you saved the settings page on an earlier version, check those four switches.
- The organization settings form opened with empty Name and Slug (Vite source patch for an upstream form reset, with a
  self-check that fails if the upstream code changes).
- Clicking Sign In before the page's JavaScript loaded submitted the form natively and put the password in the address bar.
- Accessibility: contrast in dark mode, missing `h1`/`main`, nested interactive tooltips, skip-to-content link.
## [0.11.0] - 2026-10-10
### Added
- **"Allow new sign-ups" setting** (Settings, off switch for public registration; default on, so nothing changes for existing
  sites). When off, every way of creating an account (email sign-up, social, magic link, email OTP, anonymous, ...) is refused
  with `403 SIGN_UP_DISABLED`; users who already exist still sign in, and an administrator adding a user through the admin
  plugin still works. Implemented as one user-creation hook, so no sign-in path has to be listed. Also available as the
  `signUpEnabled` option of `createAuth`.

## [0.10.0] - 2026-10-09
### Added
- **Extension point for Better Auth UI plugins.** A site can add its own settings tabs, avatar-menu items and views
  through the new `emdash-better-auth/vite` plugin (`betterAuthUi({ plugins })`) and a module that default-exports an
  array of Better Auth UI plugins. All five views register them, and `/account` and `/auth` allow the view paths the
  plugins declare. Empty by default, so existing sites are unaffected. See README, "Extending the UI". (#21)

## [0.9.4] - 2026-10-08
### Fixed
- **Creating an organization returned HTTP 500** (`Cannot query on non-indexed
  field 'id'`). The organization plugin re-reads a freshly created row with a
  `findMany` filtered by `id`, and EmDash rejects `id` as a non-indexed where
  field. The adapter's storage query now resolves an `id` equality filter with a
  direct `get()` and applies any remaining filters in memory.

## [0.9.3] - 2026-10-05

### Changed

- **README rewritten** for the current feature set (social, passwordless, 2FA,
  passkeys, API keys, organizations, OIDC provider, Stripe billing, audit log),
  with a feature-toggle table, the configuration/env reference, and the gotchas
  (autofill-locked secrets, plaintext-at-rest, sign-out ending all accounts) up
  front. `package.json` description updated to match.

## [0.9.2] - 2026-10-05

### Added

- **Links from the EmDash admin settings page to the Better Auth UI.** The
  "other half of this UI" note now has real clickable links (My account,
  Sign-in page, and Manage users / Organization / Audit log when those features
  are on) instead of just naming the paths. The reverse links (Better Auth UI
  back to EmDash admin) already existed, so navigation is now two-way.

## [0.9.1] - 2026-10-05

### Changed

- **Same avatar menu on every page.** The audit log page now has the avatar
  menu too (it only had a back button), and a page no longer hides its own link,
  so the menu keeps the same shape as you move between pages. "Switch Account"
  (multi-session) now also appears on the admin, organization and audit log
  pages, not just the account page. The audit log's "Back" button moved next to
  its title. The audit log also skips `organization:has-permission` (like
  `admin:has-permission` before it): permission-check reads are not events.

## [0.9.0] - 2026-10-05

### Added

- **Avatar-menu links to the plugin's other pages.** `/admin` (user management),
  `/audit-log` and `/organization` had no link anywhere and were reachable only
  by typing the URL. The avatar menu on the account, admin and organization
  pages now lists "Manage users", "Audit log" and "Organization" (each only when
  its feature is on; the first two only for EmDash admins), each with an icon.
- **EmDash logo on the "EmDash Admin" menu item** (the logo mark from EmDash's
  own admin, single colour to match the other menu icons).

## [0.8.7] - 2026-10-05

### Fixed

- **Themed buttons lost their colour.** An autofilled email address had been
  saved as the "Accent color", and it was written straight into the
  `--emdash-accent` CSS variable, so the sign-in button (and every accent-coloured
  control) rendered with no background. The accent (hex or rgb/hsl/oklch colour)
  and the canonical site URL (http/https) are now validated on save: an invalid
  value is not stored and the settings page shows an error toast. A junk accent
  that is already stored is ignored and the default blue is used.
- **"Access denied" on `/admin/users` for EmDash admins.** Better Auth's admin
  plugin checks a string role of `admin`, which nobody had, so even the site's
  EmDash admins were refused. A user with no explicitly stored Better Auth role
  and an EmDash role of 50 (admin) or higher now counts as `admin`. A role set
  through the admin UI still wins.
- **Admin users table unusable on phones.** Only the Name column was visible;
  Role and Status sat off-screen behind an invisible horizontal scroll. Below
  40rem the table now fits the screen, drops the "Created" column and truncates
  long names and emails.
- **Audit log table clipped on phones.** Status, Severity and IP were cut off.
  On phones it now shows When, Action and Status (date wraps); Severity and IP
  return from the `sm` breakpoint.
- **Audit log back button.** The header now has a proper "Back to admin" button
  (or "Back to account" when the admin plugin is off, so it never lands on a 404)
  and the page has a visible "Audit log" title.

### Changed

- The audit log no longer records `get-session` and `admin:has-permission`
  reads. They fired on every page load and buried real security events.

## [0.8.6] - 2026-10-05

### Fixed

- **Signed-in users were bounced to the sign-in form on `/account` (and
  `/admin`, `/audit-log`, `/organization`).** EmDash stores the signed-in user
  in its own Astro session cookie, which is a browser-session cookie (no
  Max-Age) and disappears on every browser restart, while Better Auth's cookie
  lasts 7 days. The two sessions drifted apart: `get-session` returned 200 and
  the header showed the avatar, yet every gated page saw no user and redirected
  to sign-in. The gated pages and the sign-in page now check Better Auth before
  redirecting and, if it has a valid session, re-bridge it into the EmDash
  session and reload once (a one-shot `_rb=1` marker prevents redirect loops).
  Sites can also give the Astro session the same 7-day lifetime; see the
  README "Session lifetime" note.

### Changed

- Per-request Better Auth construction moved into a shared
  `createAuthForRequest` in `route.ts` (no behavior change) so the page gates and
  the `/api/auth/*` handler always use identical configuration.

## [0.8.5] - 2026-10-04

### Changed

- **Sensitive fields are now locked by default.** The session signing key, both
  Stripe keys, and all five social-provider client ID/secret pairs are hidden
  behind an "unlock" toggle (one `editSecrets` switch for the core secrets, a
  per-provider `editSocial_<id>` switch on each social card). Their stored state
  shows read-only and masked above the form, so an admin can see what's
  configured without an editable box exposed to browser autofill. This closes
  the trap where a stray Save (or a password manager autofilling a secret field)
  silently overwrote a good credential with junk. Follows the same pattern
  `emdash-ai-search` uses to lock its connection settings.
- **Existing conditional fields now hide/show live.** Retention days, teams, and
  the two email-verification sub-toggles use a client-side `condition` (they
  appear/disappear the instant their parent toggle flips) instead of needing a
  Save round-trip.

### Security

- **The lock is enforced server-side too.** `writeKvSettings` refuses to write a
  secret or a provider's id/secret unless the matching unlock toggle came back
  `true` in the submitted form values — so the protection holds even against a
  replayed or hand-crafted payload, not just the hidden UI field.

## [0.8.4] - 2026-10-04

### Changed

- **Audit log retention field is now conditional and numeric.** The
  "Audit log retention (days)" field only appears when audit logging is
  toggled on (it's meaningless otherwise), and it's a `number_input` so the
  browser accepts digits only instead of free text. Its compliance guidance
  moved to a context note (number_input has no description slot).

### Fixed

- **Retention value could silently reset on save.** The field was persisted
  through the text path, whose trim step returned `undefined` for the number
  the `number_input` submits — deleting the key and falling back to the 365
  default on every save. Retention now has its own numeric write branch
  (coerce + clamp to a non-negative integer; blank/invalid clears to default,
  an explicit `0` is stored as keep-forever).

## [0.8.3] - 2026-10-04

### Added

- **Cross-navigation between the two UI surfaces.** This plugin spans two
  completely separate UI systems — EmDash's native admin and Better Auth
  UI's own pages — with no shared nav. Removing the site's old homepage
  admin link made this an actual gap, not just a cosmetic one.
  - Every Better Auth UI page's `UserButton` dropdown (`/account`, `/admin`,
    `/organization`) now gets an "EmDash Admin" entry linking to
    `/_emdash/admin`. On `/account` and `/organization` it only shows for
    signed-in EmDash admins (role >= 50, resolved server-side); on `/admin`
    it's unconditional since reaching that page already requires admin.
  - The Better Auth settings page (inside EmDash admin) gets a banner
    pointing admins at `/account` and `/admin` for the Better Auth UI side.

## [0.8.2] - 2026-10-04

### Fixed

- **Generic OAuth could silently hijack a built-in social provider.** A
  `GENERIC_OAUTH_CONFIG` entry whose `providerId` matched a built-in id
  (`google`/`github`/`facebook`/`twitter`/`cloudflare`) would be accepted by
  Better Auth (only a server log warning, never rejected) and would **win**
  over the admin-configured built-in provider for that callback path. Now
  rejected at `resolveSettings` — a colliding entry is dropped before it
  ever reaches the plugin, same as any other invalid entry.
- **Signing out of one account killed the whole browser session when
  multi-session was on.** `/sign-out` only ends the *active* Better Auth
  session; it never promotes another signed-in account. The EmDash session
  bridge was tearing itself down unconditionally on any sign-out, so a user
  with two concurrent accounts lost their EmDash session entirely even
  though a second account was still validly signed in. The bridge now checks
  for a remaining device session first and re-bridges to it instead of
  logging out, matching the "switch accounts" intent of multi-session.
- **Audit logging drowned itself in its own noise.** Every view of the
  audit log (the admin page, the account "Recent activity" card) was itself
  captured as a new `audit-log:*` entry, so the feature's own traffic
  quickly buried the real events (sign-ins, bans, OAuth grants) it exists to
  surface. Added a `beforeLog` filter that drops the viewer's own reads.

### Changed

- **Audit log table UI.** Fixed column widths + truncation (the Severity and
  IP columns no longer visually collide, the Action column no longer wraps
  into the row below it), a card border around the table instead of it
  floating on the bare page background, a shortened IP display (full value
  still in the `title` tooltip), and a header bar on the admin `/audit-log`
  page (previously had no title or site branding at all).
- **Account settings column widens** when org/OIDC/multi-session add extra
  Settings tabs — the fixed 28rem width was sized for the base 2-tab layout
  and became cramped once more tabs were registered.

## [0.8.1] - 2026-10-04

### Fixed

Four bugs caught live-testing 0.8.0 on a real deployed Worker with the new
flags enabled (self-check and build alone hadn't exercised these paths):

- **OIDC: every auth request 500'd once the identity-provider flag was
  turned on.** The `jwt()` plugin (required alongside `oauthProvider()`)
  persists its signing keypairs in a `jwks` model that was never declared as
  a plugin-storage collection, so the adapter threw `No storage collection
  for model "jwks"` on `/api/auth/get-session` and everything else. Added the
  `jwks` collection + adapter routing.
- **Audit log: the account page blanked (500/empty) and the admin page
  looped back to the homepage.** Three compounding issues:
  - HeroUI v3's `<Table>` is a react-aria *collection* component
    (`TableRoot > TableContent > …` primitives); the flat `Table`/`Tabs` API
    used here threw `cannot be rendered outside a collection` on both SSR
    and the client. Replaced with a plain semantic `<table>` + a native
    `<select>` status filter + prev/next paging — a log table needs none of
    react-aria's selection/keyboard-nav machinery, so this is simpler and
    SSR-safe, not a workaround.
  - The list call used `authClient.auditLog.listAuditLogs(...)`; the audit
    plugin's client only declares raw `pathMethods` (no generated helper),
    so Better Auth derived the wrong path (`/audit-log/list-audit-logs`,
    404). Fixed by calling the real path directly via `authClient.$fetch`.
  - The admin page was a bare `/audit-log` route, but `Astro.locals.user` is
    only reliably populated on the auth-provider **catch-all** routes (the
    same reason `/account` and `/admin` are catch-alls with a redirecting
    alias) — so the admin gate saw no user and bounced to sign-in, which
    then bounced an already-logged-in admin to `/`. Restructured to
    `/audit-log/[...path]` + a bare `/audit-log` alias, matching the
    existing `/account`/`/admin` pattern.

## [0.8.0] - 2026-10-04

### Added

- **Audit logging.** Opt-in (`auditLogEnabled`, off by default) via the
  `better-auth-audit-logs` plugin: captures auth events (sign-in/up, password &
  email change, 2FA, admin ban/impersonate, …) with IP, user-agent, and
  inferred severity.
  - **No migration.** The package normally creates its own `auditLog` table via
    a Better Auth migration; instead we route it through a custom
    `AuditLogStorage` backend (`src/audit-log-storage.ts`) over a new
    `auditLogs` plugin-storage collection — consistent with the plugin's
    zero-migration design. `Date`/`metadata` are serialized to ISO string / JSON
    for D1 and parsed back on read.
  - **Non-blocking + privacy.** Writes are fire-and-forget (`nonBlocking`), so
    they never delay an auth response, and PII is hash-redacted
    (`piiRedaction: { strategy: "hash" }`) — raw request bodies/secrets are not
    stored; IP + user-agent are kept for forensics.
  - **Two views (HeroUI, reusing the existing table/query stack — no new UI
    deps):** an admin-only site-wide log at `/audit-log` (server-gated to
    EmDash admins, role ≥ 50), and a per-user "Recent activity" card in the
    account settings showing only the signed-in user's own events (the list
    endpoint scopes to the session user).
  - **Configurable retention.** `auditLogRetentionDays` setting, default **365**
    (the PCI DSS 12-month baseline; inside GDPR's practical 1–3yr range and
    bounds D1 growth). `0` = keep forever. Raise for HIPAA (~6y) / SOX (~7y).
    Old entries are swept in the background off auth traffic (never blocks a
    request). *Compliance figures are guidance — verify against your own
    obligations.*

## [0.7.0] - 2026-10-04

### Added

- **Magic-link sign-in.** Opt-in passwordless email-link sign-in
  (`magicLinkEnabled`, off by default) via the Better Auth `magicLink` plugin.
  Links are sent through the EmDash email pipeline and are single-use. UI wired
  on the auth island. No migration (uses the `verification` storage collection).
- **Email one-time codes (OTP).** Opt-in passwordless code-based sign-in, email
  verification, and password reset (`emailOtpEnabled`, off by default) via the
  Better Auth `emailOTP` plugin. Codes sent through the EmDash email pipeline;
  OTP change-email / verification wired into account settings. No migration.
- **Guest (anonymous) sessions.** Opt-in (`anonymousEnabled`, off by default)
  via the Better Auth `anonymous` plugin: a "Continue as guest" button creates
  an authenticated throwaway user that can be linked to a real account later.
  The `isAnonymous` flag rides `users.data` JSON — no migration. Guest users are
  created without a username (the username requirement is relaxed for them).
- **Multiple accounts per browser.** Opt-in (`multiSessionEnabled`, off by
  default) via the Better Auth `multiSession` plugin: a browser can hold several
  signed-in accounts and switch the active one from the user menu. The EmDash
  session bridge re-runs on account switch so server-rendered pages follow the
  active account. Also enables the OIDC `select-account` screen. Sessions use
  the existing `session` collection — no migration.
- **Extra OAuth / OIDC providers (Generic OAuth).** Opt-in
  (`genericOAuthEnabled`, off by default) via the Better Auth `genericOAuth`
  plugin. Providers (Keycloak, Okta, Auth0, Microsoft Entra, …) are configured
  from the `GENERIC_OAUTH_CONFIG` Worker env var (a JSON array) and render as
  normal social sign-in buttons; the toggle is inert until at least one provider
  is configured. Accounts use the existing `accounts` collection — no migration.
- **Breached-password rejection (Have I Been Pwned).** Opt-in (`hibpEnabled`,
  off by default) via the Better Auth `haveIBeenPwned` plugin: sign-up and
  password change reject passwords found in known breaches (k-anonymity range
  query — only the first 5 chars of the SHA-1 hash leave the Worker). No storage,
  no UI.

### Fixed

- **OIDC provider flag was never passed to the auth route.** `oidcProviderEnabled`
  resolved from settings but wasn't forwarded into the Better Auth options in
  `route.ts`, so the identity-provider plugin never actually registered at
  runtime. It is now wired through.

### Changed

- **Username is no longer hard-required for passwordless / guest sign-ups.** The
  create-time username guard now only applies to password-based, non-anonymous
  sign-ups (where the UI collects a username). Magic-link, email-OTP, and
  anonymous users are created without one and can claim a username later from
  account settings. (Email/password sign-up still requires a username.)
- Settings page gained grouped toggles for the new plugins plus a status banner
  when "Extra OAuth / OIDC providers" is on without any `GENERIC_OAUTH_CONFIG`
  entries.

## [0.6.0] - 2026-10-04

### Added

- **OIDC / OAuth 2.1 identity provider.** Opt-in support (via the
  `@better-auth/oauth-provider` plugin, with the core `jwt` plugin) that turns
  the site into an OpenID Connect provider: other applications can let users
  "Sign in with this site" through the authorization-code + PKCE flow, fetch
  UserInfo, and manage their own OAuth clients. Gated behind an
  `oidcProviderEnabled` setting (off by default). OpenID discovery is served at
  `/api/auth/.well-known/openid-configuration` and the endpoints under
  `/api/auth/oauth2/*`; JWKS at `/api/auth/jwks`. All client / token / consent /
  resource records persist to plugin storage through the EmDash adapter — **no
  database migration required** (new collections: `oauthClients`,
  `oauthAccessTokens`, `oauthRefreshTokens`, `oauthConsents`,
  `oauthClientAssertions`, `oauthClientResources`, `oauthResources`).
  - **UI.** The Better Auth UI oauth-provider plugin is wired on both islands:
    the auth island renders the consent view (`/auth/oauth-consent`) and the
    OAuth sign-up view (`/auth/oauth-sign-up`, for `prompt=create`); the account
    island adds a "Connected applications" security card (apps the user
    authorized, with a remove action) and an "OAuth clients" tab (create / edit /
    delete / rotate secret). Both match the backend flag.
  - The redirect screens reuse the plugin's existing pages — login at `/login`,
    consent/sign-up under `/auth/*` — so no new routes are injected.

### Changed

- **Settings page regrouped.** The Better Auth admin settings form now orders
  fields by concern (email verification → feature plugins → identity provider →
  billing → branding → signing secret) instead of an interleaved list, and adds
  status banners that flag an enabled-but-inert feature (billing on with no
  Stripe key; teams on with organizations off). A note records that username is
  always required (it has no toggle by design).
- **Version sync.** The companion settings plugin's reported version
  (`SETTINGS_PLUGIN_VERSION` and the descriptor `version`) now tracks the
  package version instead of a stale `0.1.0`.

## [0.5.0] - 2026-10-03

### Added

- **Organization (multi-tenancy) plugin.** Opt-in `organization` support via the
  Better Auth organization plugin: organizations, members, invitations, and
  optional teams. All models persist to plugin storage through the EmDash
  adapter — **no core database columns or migrations required**. Gated behind an
  `orgEnabled` setting (off by default); teams behind `teamsEnabled` (only
  meaningful when organizations are on). Adds an "Organizations" tab to the
  account settings and prebuilt `/organization` management pages
  (settings / people / teams) with an organization switcher.
- **Stripe subscription billing.** Opt-in per-user subscription billing via the
  Better Auth Stripe plugin, gated behind a `billingEnabled` setting (off by
  default). A Stripe customer is created on sign-up; the "Billing" tab (pricing,
  checkout, portal, cancel) appears in account settings when billing is enabled
  and at least one plan resolves a monthly price id. Plans are defined once in
  `billing-plans.ts`; price ids are operator config injected at runtime from env
  (`STRIPE_PRICE_<PLAN>_MONTH` / `_YEAR`). Subscriptions persist to a
  `subscriptions` plugin-storage collection — **no migration**. The user's
  `stripeCustomerId` rides `users.data` JSON.
- **Admin plugin.** Opt-in user management (create / ban / impersonate / list,
  string role) via the Better Auth admin plugin, gated behind an `adminEnabled`
  setting. Role / ban fields route to `users.data` JSON, never EmDash's numeric
  `users.role`. The `/admin` page is gated server-side to EmDash admins
  (role ≥ 50).
- **API key and passkey plugins.** Opt-in programmatic API keys
  (`apiKeyEnabled`) and passwordless WebAuthn passkeys (`passkeyEnabled`), each
  behind its own setting. Credentials persist to `apikey` / `passkey`
  plugin-storage collections — no migration. Passkey relying-party id/origin are
  derived from the canonical base URL.
- **Additional social providers.** Facebook, X/Twitter (`twitter`), and
  Cloudflare sign-in, data-driven from `SOCIAL_PROVIDERS` (Google and GitHub
  already supported). A provider is enabled only when both client id and secret
  resolve.
- **Configurable auth-page theming.** Accent color and site logo on the sign-in
  / sign-up pages.
- **Anti-flash login hint cookie.** Avoids a logged-out flash on authenticated
  navigations; the EmDash session is now bridged on all sign-in paths.

## [0.4.0] - 2026-09-14

### Added

- **TOTP two-factor authentication (2FA).** Users can enroll in TOTP via their
  account settings (scan QR code with an authenticator app), use TOTP codes on
  sign-in, and recover with backup codes. Two-factor authentication is a site
  feature flag (`twoFactorEnabled` setting) — disabled by default.
- **Plugin-storage `twoFactors` collection.** Per-user TOTP secrets and backup
  codes live in a dedicated plugin storage collection (`twoFactors`), **no core
  database columns or migrations required**. EmDash's `users` table is unchanged.
- **Adapter two-factor handling.** The EmDash adapter now:
  - routes the `twoFactor` model to the `twoFactors` storage collection;
  - stores `twoFactorEnabled` in the `users.data` JSON column (no migration);
  - surfaces `twoFactorEnabled` on user reads.
- **Admin setting toggle.** A new `twoFactorEnabled` boolean setting in the
  Better Auth settings page to turn the feature on/off for the whole site.
- **Two-factor plugin issuer.** The TOTP issuer is derived from the canonical
  site URL (hostname) so authenticator apps label entries with the site name.
- **Account + auth UI wiring.** The Better Auth UI `twoFactorPlugin` is
  registered on both the account island (Security tab enrollment card: QR +
  backup codes, disable) and the auth island (the TOTP challenge shown on
  sign-in). Both are gated on the same `twoFactorEnabled` site flag so the UI
  never diverges from the backend. The `/auth/[...path]` route guard explicitly
  allows the `two-factor` challenge segment when the flag is on (the base
  `viewPaths.auth` from `@better-auth-ui/core` only augments that path at the
  type level, not at runtime, so an unguarded challenge path would 404).
- **EmDash session bridge for 2FA sign-in.** The `two-factor/verify-totp` and
  `two-factor/verify-backup-code` endpoints now establish the EmDash Astro
  session, like `sign-in/email` does. For a 2FA user, `sign-in/email` only
  returns a challenge (no session yet); the session is created when the second
  factor is verified, so without bridging there the site's SSR (header,
  login-gated pages) would still treat the user as logged out.

## [0.3.0] - 2026-09-13

### Added

- **Subscriber profile editing.** Public, login-gated account settings at
  `/account` — a new `AccountView` island rendering Better Auth UI's `Settings`
  (account + security tabs), reusing the same auth client, HeroUI styling,
  theme plugin, and username plugin as the sign-in/up pages. Served via a
  `/account/[...path]` catch-all (Better Auth UI's `account`/`security` views)
  plus a friendly `/account` alias that forwards into it, mirroring `/login`
  → `/auth/*`. Login-gated: anonymous visitors are redirected to sign-in.
- **Editable fields:** name, username (from the username plugin), and **bio**.
  Bio is stored in EmDash's `users.data` JSON column (no migration); the adapter
  merges it in without clobbering other keys and surfaces it on user reads.
- **Avatar:** editable via Better Auth UI's built-in avatar control. With no
  custom upload handler configured, Better Auth UI resizes the image and stores
  a compact data URL directly in `user.image` (→ `users.avatar_url`), so avatar
  changes work with no backend. R2-backed avatar upload (via EmDash's media
  pipeline) is a planned follow-up.

Verified end-to-end (Playwright + live deploy): the account page renders
name/username/bio, the login-gate redirects anonymous visitors, and a saved
bio round-trips through `users.data`.

## [0.2.0] - 2026-09-12

### Added

- **Username support via Better Auth username plugin.** Users register with a
  required username and can sign in with it instead of email, giving a public
  identity that never exposes their email address.
- **Plugin-storage `usernames` collection.** Username records live in a
  dedicated plugin storage collection keyed by userId (`username` +
  `displayUsername`), **no core database columns or migrations required**.
  EmDash's `users` table is unchanged.
- **Adapter username handling.** The EmDash adapter now, for the user model:
  - stores/syncs the username record on create and update (a rename frees the
    old handle; a failed user insert rolls the claimed handle back);
  - resolves `username`/`displayUsername` where-clauses back to a user so
    **sign-in by username and duplicate detection work** (the plugin looks users
    up by username, which the `users` table has no column for);
  - augments user reads with `username`/`displayUsername`;
  - frees the handle on user delete, including bulk `deleteMany`/`updateMany`.
- **Client-side `usernameClient`** for sign-in by username and availability
  checks.

### Notes

- **Username is always required** (enforced in a `databaseHooks.user.create`
  hook); `displayUsername` is optional and derived from `username` when omitted.
- **Email remains required** for account recovery (never exposed publicly).
- **Uniqueness is enforced at the application level**, not by the database.
  EmDash 0.30 treats `uniqueIndexes` as regular (queryable) indexes with no
  uniqueness constraint, so a duplicate handle is rejected by Better Auth's own
  availability check and by the adapter's owner check. This is check-then-write,
  so a small race window exists under truly concurrent same-handle signups —
  negligible for the blog/community use case, and it becomes atomic
  automatically if EmDash begins enforcing `uniqueIndexes`.
- Usernames are normalized (lowercased) by the Better Auth plugin before the
  adapter, so uniqueness is case-insensitive.

### Fixed (review of the initial username implementation)

- Corrected plugin imports: `username` from `better-auth/plugins` and
  `usernameClient` from `better-auth/client/plugins` (the previous
  `better-auth` / `better-auth/react` imports broke the consuming-site build).
- Replaced a no-op `signUp.validate` (not a real Better Auth option) with a
  `databaseHooks.user.create.before` hook that actually enforces the required
  username.
- Removed a bogus `username: { modelName: "username" }` mapping (the plugin adds
  fields to the user model; there is no separate `username` model).
- Implemented the username→user reverse lookup and bulk-delete handle cleanup
  the initial pass was missing.
- Username is stored in plugin storage only, no migration needed. EmDash's
  `users` table columns remain unchanged.

## [0.1.0] - 2026-09-04

## [0.1.0] - 2026-09-04

Initial release. Email/password + social authentication for EmDash CMS,
powered by Better Auth with prebuilt Better Auth UI pages.

### Added

- **Email/password auth** with prebuilt, self-styled Better Auth UI pages at
  `/auth/*` plus `/login` and `/signup` aliases (sign-in, sign-up,
  forgot-password, reset-password, sign-out) and a light/dark/system theme
  toggle.
- **Real EmDash users.** Sign-ups create rows in EmDash's own `users` table via
  a custom Better Auth adapter — first-class users, governed by EmDash RBAC,
  with **no database migrations**. Sessions/accounts/verifications live in
  EmDash plugin storage (namespace `auth:better-auth`).
- **Session bridging** to EmDash's own session cookie, so one account works for
  both the public site and `/_emdash/admin` (subject to role). New sign-ups
  default to the lowest role (subscriber).
- **Mandatory email verification** by default: unverified users cannot sign in;
  the sign-in attempt is blocked and the verification link re-sent, the UI
  routes to `/auth/verify-email`, and clicking the link verifies and auto
  signs-in. Configurable (can be relaxed to "soft").
- **Password reset** wired to EmDash's email pipeline (`runtime.email`),
  provider-agnostic (works with any `email:deliver` provider, e.g. `emdash-smtp`).
- **Social sign-in — Google and GitHub.** Data-driven provider list; each turns
  on only when both its client ID and secret are configured (env vars or the
  admin UI). Auth-page buttons reflect exactly what the backend enables. Adding
  another provider is a two-line change (`SocialProviderId` union +
  `SOCIAL_PROVIDERS`).
- **Canonical base-URL resolution** for absolute links in verification/reset
  emails: `BETTER_AUTH_URL` env → Astro `site:` config → request origin.
- **Optional admin settings page** via the companion `betterAuthSettingsPlugin()`
  — verification toggles, canonical URL, the Better Auth secret, and per-provider
  social credentials (each provider shown as a card with its copyable callback
  URL). Values persist to plugin storage and are read at request time with
  env-var fallback (saved settings win per field).
- **"Continue with EmDash"** cross-link to EmDash's native passkey login, so
  passkey-only admins are never stranded.

### Security notes

- Secret fields entered in the admin UI are stored in the database (masked in
  the UI, **not encrypted at rest**), the same way `emdash-smtp` stores its API
  key. For the session signing key, prefer leaving the admin field blank and
  setting `BETTER_AUTH_SECRET` as a Worker secret. See the README security note.

[Unreleased]: https://github.com/theweekendprojects/emdash-better-auth/compare/v0.9.3...HEAD
[0.9.3]: https://github.com/theweekendprojects/emdash-better-auth/compare/v0.9.2...v0.9.3
[0.9.2]: https://github.com/theweekendprojects/emdash-better-auth/compare/v0.9.1...v0.9.2
[0.9.1]: https://github.com/theweekendprojects/emdash-better-auth/compare/v0.9.0...v0.9.1
[0.9.0]: https://github.com/theweekendprojects/emdash-better-auth/compare/v0.8.7...v0.9.0
[0.8.7]: https://github.com/theweekendprojects/emdash-better-auth/compare/v0.8.6...v0.8.7
[0.8.6]: https://github.com/theweekendprojects/emdash-better-auth/compare/v0.8.5...v0.8.6
[0.8.5]: https://github.com/theweekendprojects/emdash-better-auth/compare/v0.8.4...v0.8.5
[0.8.4]: https://github.com/theweekendprojects/emdash-better-auth/compare/v0.8.3...v0.8.4
[0.8.3]: https://github.com/theweekendprojects/emdash-better-auth/compare/v0.8.2...v0.8.3
[0.8.2]: https://github.com/theweekendprojects/emdash-better-auth/compare/v0.8.1...v0.8.2
[0.8.1]: https://github.com/theweekendprojects/emdash-better-auth/compare/v0.8.0...v0.8.1
[0.8.0]: https://github.com/theweekendprojects/emdash-better-auth/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/theweekendprojects/emdash-better-auth/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/theweekendprojects/emdash-better-auth/compare/v0.5.0...v0.6.0
[0.3.0]: https://github.com/theweekendprojects/emdash-better-auth/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/theweekendprojects/emdash-better-auth/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/theweekendprojects/emdash-better-auth/releases/tag/v0.1.0
