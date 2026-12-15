# Prisoner Property UI — Technical Implementation

How this front end is put together: the shape of a request, what lives where, and what it depends on.
For the service as a whole — both repos, diagrams, the domain model, messaging — see the
[architecture doc](https://github.com/ministryofjustice/hmpps-prisoner-property-api/blob/main/docs/architecture.md)
in the API repo.

**Related docs:**
[Business overview](https://github.com/ministryofjustice/hmpps-prisoner-property-api/blob/main/docs/business-overview.md) (what the service does and why) ·
[Architecture](https://github.com/ministryofjustice/hmpps-prisoner-property-api/blob/main/docs/architecture.md) ·
[API technical implementation](https://github.com/ministryofjustice/hmpps-prisoner-property-api/blob/main/docs/technical-implementation.md) ·
[README](../README.md) (setup, environment variables, running, tests)

> Links into the API repo are absolute on purpose — relative links silently 404 across repositories.

**Not repeated here:** local setup, OAuth2 credentials, Redis, build and test commands are all in the
[README](../README.md).

---

## What this app is

A standard HMPPS DPS front end — Express + Nunjucks + GOV.UK/MoJ Frontend, built from
[hmpps-template-typescript](https://github.com/ministryofjustice/hmpps-template-typescript). It holds
**no data of its own**. Every screen is assembled from other services' APIs, and every write is a call to
`hmpps-prisoner-property-api`.

**It does not call Locations Inside Prison.** Storage locations reach this app only through the property
API. This is the most common wrong assumption about the front end, so it's worth stating plainly.

---

## The shape of a request

The app-wide middleware stack is assembled in `server/app.ts`, in this order:

```
browser
  → setUpHealthChecks      /health, /info — before auth, so probes never sign in
  → setUpWebSecurity       helmet, CSP
  → setUpWebSession        session (Redis in deployed envs, memory locally)
  → setUpWebRequestParsing body / urlencoded
  → setUpStaticResources   assets
  → nunjucksSetup          view engine, filters
  → setUpAuthentication    passport — signed in?
  → authorisationMiddleware token still valid? (Token Verification API)
  → setUpCsrf              csrf-sync
  → setUpCurrentUser       decode JWT → res.locals.user (incl. roles)
  → dpsComponents          shared DPS header / footer
  → routes(services)       ↓
```

and then, inside a route:

```
  → requireManageRole      does this user hold the role for this journey?      (write journeys only)
  → requireActivePrison    is their caseload prison live on DPS?               (write journeys only)
  → route handler          validate input, orchestrate
      → service            orchestration (+ small TTL caches)
        → data client      REST call with a service token
  → utils/ view builder    API shapes → template-ready view model
  → Nunjucks render
```

The two gates are the interesting part: **role** answers "may this person do this at all", **active
prison** answers "is this prison using DPS for property yet". Both must pass to write. Note they are
route-level, not app-level — a read-only page passes through neither.

---

## Directory map

| Path | What's in it |
| --- | --- |
| `server/routes/` | Every route, one file per group. `index.ts` only composes them; `journeys/` holds the four write journeys, `admin/` the two admin areas, and `journeyHelpers.ts` the context guard they share. |
| `server/services/` | Orchestration between routes and data clients. Some hold small caches. |
| `server/data/` | REST clients, one per external API, plus the Redis client and audit client. |
| `server/utils/` | View-model builders and Nunjucks filters — where API shapes become template shapes. |
| `server/middleware/` | Session, auth, CSRF, security headers, health, and the role/active-prison gates. |
| `server/views/` | Nunjucks templates: `pages/**`, `partials/**`, and `components/**` — which holds exactly one thing, a local fork of the MoJ pagination component. |
| `server/config.ts` | All environment configuration, in one place. |

---

## Routes

`server/routes/index.ts` is 32 lines: it builds the one shared gate — `requireActivePrison`, which needs
the two services — and mounts eight routers, passing that gate to the four write journeys.
`requireManageRole` needs no construction, so each journey imports it directly. Each group below is its
own file.

| Group | File | What it does | Gated by |
| --- | --- | --- | --- |
| **Establishment property list** (`/`) | `establishmentList.ts` | The landing page: all property in the user's active caseload prison, searchable, filterable and paginated, with the summary tiles. Renders a "no caseload" page if the user has none. | — |
| **Prisoner property** (`/prisoner/:prisonerNumber`) | `prisonerProperty.ts` | One person's property: held in this establishment, plus property still elsewhere that's due to transfer in. | — |
| **Property history** (`/prisoner/:prisonerNumber/history`) | `prisonerProperty.ts` | The timeline tab — property events interleaved with the person's arrivals and transfers. | — |
| **Property returned or transferred** (`/prisoner/:prisonerNumber/returned`) | `prisonerProperty.ts` | The third tab: a plain table of the person's property that has left storage — removed, returned, disposed or transferred out. | — |
| **Container history** (`/prisoner/:prisonerNumber/container/:id`) | `prisonerProperty.ts` | Everything that ever happened to one container. | — |
| **Prisoner photo** (`/prisoner/:prisonerNumber/image`) | `prisonerProperty.ts` | Proxies the photo from Prison API so the browser never holds a token. | — |
| **Add container** | `journeys/addContainer.ts` | Search → details → where stored → location → check answers → confirm. | manage + active prison |
| **Change container** | `journeys/changeContainer.ts` | Details → where stored → location → check → confirm. | manage + active prison |
| **Remove container** | `journeys/removeContainer.ts` | Reason → (transfer interruption) → check → confirm. | manage + active prison |
| **Combine containers** | `journeys/combineContainer.ts` | Select → details → location → check → confirm. Details offers each source's storage location or a new one; a source location skips the location step, because the location list counts the sources as still occupying their spaces (the API's combine does not). Excess property instead goes to a where-stored step: off-site at Branston, a source's prison location, or a new one. | manage + active prison |
| **Admin: prisons** (`/admin/prisons`) | `admin/prisons.ts` | The rollout console: switch prisons onto DPS, and control the warning staff see on the NOMIS property screens (OIDMPCON and OIUPROPE). | admin |
| **Admin: locations** (`/admin/locations`) | `admin/locations.ts` | Add, edit and remove a prison's storage locations. | location admin |
| **Admin: legacy clean-up** (`/admin/prisons/:agencyId/cleanup`) | `admin/cleanup.ts` | Preview what the fixed 13-month retention rule would mark as removed of a prison's NOMIS backlog (people released, died, escaped or absconded, or moved on more than 13 months ago; confiscated property and future disposal dates left alone), run it, and follow the queued job. The archived records then read "Legacy property record archived following DPS migration" in both histories (`utils/legacyCleanup.ts`). The job page reloads itself every 5 s with a CSP-nonced inline script - not a meta refresh, which fails the accessibility checks. | admin |

All three person tabs share `partials/personHeader.njk`, which is where the *Add property* button lives.
Any handler rendering one of them has to compute `canManage` the same way, or the button appears on a tab
where the write gate will then refuse it (MAPB-738).

The four write journeys share a shape: each step validates and stashes state in the session, `check`
renders a summary, and only `confirm` calls the API. `journeyHelpers.ts` holds the `resolveContext` guard
every step runs first. **Combine is the exception to how you enter one**: its entry point is a POST from
the person page (it carries the selected containers), so it is the one journey you cannot reach by typing
a URL.

Receipt is controlled by `RECEIVE_CONTAINERS_ENABLED`, defaulting to `false`. The local `feature.env`
enables it for browser tests. The incoming lookup and receipt endpoints must be deployed before enabling
it in any environment. Preprod and production also depend on the NOMIS write-back decision tracked in
[ministryofjustice/hmpps-prisoner-property-api#141](https://github.com/ministryofjustice/hmpps-prisoner-property-api/pull/141).

When enabled, the details step calls `GET /property-containers/incoming` with the prisoner number,
receiving prison and explicitly entered previous seal, otherwise the current seal. The API returns a
list of matches; when there is more than one, staff select the incoming container, with the sending
establishment, property type, creation date and reference shown to distinguish records. The selection
is retained when adding another container or returning from check answers, and checked against a fresh lookup
on submission. Changing the seal used for matching clears the selection. A match is saved separately from
entered answers, using the existing container ID and the API's eligibility decision. An automatic current-seal match never
populates the optional previous-seal answer; editing the seal triggers a new lookup.
'Check your answers' names the sending establishment, shows the reference when a match was selected, and
shows its existing property type and disposal date. It explains that those values are retained instead of the
answers entered on the details page.
Storage choices use the source's type, so incoming excess property still chooses between an internal
location and Branston.

Confirmation sends `prisonerNumber`, `receivingPrisonId`, the current seal and destination location to
`POST /property-containers/{id}/receive`. This preserves the container ID and history. Only a `404` with
`INCOMING_CONTAINER_NOT_FOUND` for a current seal takes the ordinary create path. A missing explicit
previous seal produces a field error; other lookup failures propagate without falling back to create.

If a matched source container's status is anything other than `TRANSFER` (Transferred out), the
check-answers page describes it as property at the source prison and warns that receiving it will transfer
ownership. This applies regardless of whether the container is in the person's "Property due to be
transferred in" list or has a receiving-prison flag. Without a warning, the match is described as property
due in from the source prison. The instruction
distinguishes a current-seal match (physically verify the seal) from a previous-seal match (confirm it is
the same container), displaying only the applicable instruction. This warning is informational and does not
require a checkbox acknowledgement. It uses the source status returned by the lookup, not the "Stored"
status shown for the destination on check answers. The history remains the
API's standard `RECEIVED` event; recording the additional confirmation context requires a separate API
change.

Matches are recalculated on every details submission. Repeated current seals and repeated source IDs
are rejected before confirmation. Mixed batches can create new property and receive existing property;
each API call is still a separate transaction. Receipt errors return to details without creating a
replacement container; create errors use the existing create-specific handling, including the duplicate
seal message. In a partially completed batch, the error is based on the failed operation and completed
containers are not retried. The journey reads `config.receiveContainersEnabled` for the current mode and
records the mode used to resolve the draft in `receiveContainersEnabledAtResolution`. If the flag changes
before confirmation, no writes are made: the user is returned to details to resolve the matches again.

When the flag is off, the existing create-and-link flow remains available: a matching current seal
supplies the recorded previous seal without putting it into the user's previous-seal answer. It uses
the incoming-list eligibility rule, whereas the new flow follows the API, which intentionally permits
receipt at a different expected destination.

The timeline supports the `RECEIVED` event introduced by
[API PR #141](https://github.com/ministryofjustice/hmpps-prisoner-property-api/pull/141), using its event-time
`sealNumber` and `fromPrisonName` for "Property container [Seal] confirmed as received from [sending
establishment]". Linked `CREATED_SEALED` events use added-to-storage wording and name the previous seal
when available. When `relatedContainerSealNumber` supplies a different previous seal for a `RECEIVED`
event, receipt wording adds ", previously recorded with seal number [old seal]".

### The establishment list

Two behaviours on that page are worth knowing before changing it:

- **Search and filters persist.** The resolved query string is kept in the session and reapplied when the
  user comes back from a journey, so returning from a container doesn't silently drop their filters.
  `/?clear=1` is the explicit reset.
- **Applied filters render as removable tags**, with a clear-all link — because the filter panel is
  collapsed by default, and without the tags nothing on screen says the list is filtered, or on what.

One oddity: "Due for transfer in" is a *pseudo-status*. It shares the status checkbox group in the UI but
is a separate concern in the API, so it is mapped in and out via `TRANSFER_IN_FILTER_VALUE` rather than
being a `ContainerStatus`.

---

## Services

Thin by design — most are a pass-through to a data client. The exceptions earn their keep:

| Service | Responsibility |
| --- | --- |
| `prisonerPropertyService` | Everything property. A direct wrapper over the property API client. |
| `prisonerService` | Prisoner detail and photo, plus the NOMIS splash-screen read/write logic for the property screens OIDMPCON and OIUPROPE, which are always warned/blocked together (idempotent add/update/remove of the caseload condition on each screen; state shown from OIDMPCON). |
| `userService` | The signed-in user's active caseload — which scopes the whole app — and staff display-name lookups. **Caches names in memory for 1 hour.** |
| `activeAgenciesService` | Is this prison live on DPS? **Read live, not cached** — see below. |
| `auditService` | Records page views and write actions to HMPPS Audit over SQS. |

`userService`'s name cache is process-local and deliberately so: names are cheap to rebuild and tolerate
being an hour stale.

**`activeAgenciesService` deliberately has no cache**, and it must stay that way. It had a five-minute TTL,
invalidated on an admin toggle — but the invalidation only reached the pod that served that POST, so every
other pod carried on refusing writes for a prison that had just been switched on. Staff saw roughly every
other request fail with the "not authorised" page (MAPB-739). A per-pod cache cannot be invalidated from
another pod, so there is no version of that design that works. The read is the property API's `/info`,
itself actuator-cached for two seconds over a table with a few hundred rows, and the set changes a handful
of times across the whole rollout. The last successful read is kept only as a fallback for when that call
fails, so a blip leaves edits blocked rather than opening them up.

The API removed its own copy of this cache for exactly the same reason. Don't reintroduce it here.

---

## Data clients

All extend `RestClient` from `@ministryofjustice/hmpps-rest-client` and are constructed in
`server/data/index.ts`.

| Client | Service | Used for | Token |
| --- | --- | --- | --- |
| `prisonerPropertyApiClient` | Property API | All property reads and writes; box locations; summary; active agencies; location admin | `asSystem(username)` — except `getActiveAgencyIds()`, which hits the public `/info` **unauthenticated** |
| `prisonerSearchApiClient` | Prisoner Search | Prisoner detail; name/number search scoped to one prison | `asSystem(username)` |
| `prisonApiClient` | Prison API | Prisoner photo; NOMIS splash-screen management | `asSystem(username)` |
| `manageUsersApiClient` | Manage Users | Active caseload; staff display names | `asUser(token)` for the caller's own caseload; `asSystem(username)` when looking up *another* user |
| `hmppsAuditClient` | HMPPS Audit | Page-view and write audit events | AWS SQS, not JWT |

### The two-token model

This trips people up, so it's worth being precise:

- **`asUser(token)`** — the signed-in user's own token. Used only for `/users/me/caseloads`, because the
  answer *is* "who is the caller".
- **`asSystem(username)`** — a service (client-credentials) token that carries the acting username. Used
  for everything else. The service, not the user, holds the permission; the username rides along so the
  downstream service can attribute the action.

Service tokens are cached by the shared `AuthenticationClient` — in Redis when `REDIS_ENABLED`, in memory
otherwise. Redis is used for exactly two things: that token store, and the session store.

### Admin write audit coverage

Successful admin writes emit `EDIT_PRISON_ACTIVE_STATE`, `EDIT_PRISON_NOMIS_SCREEN`,
`CREATE_PROPERTY_LOCATION`, `EDIT_PROPERTY_LOCATION` or `DELETE_PROPERTY_LOCATION` with the acting username,
request correlation ID and the changed establishment or location and its new values. The subject is
`NOT_APPLICABLE`; action names and subject type are pending confirmation by HMPPS Audit & Reporting.
Audit failures are logged and do not reverse a successful write. Location names are user-entered and
must not contain personal information. NOMIS screen changes involve two separate Prison API writes; if
the second fails after the first succeeds, the UI does not emit a successful action event for the partial change.

The property API at `37a086ba60e665be2d19027822e940c8b3b8c56a` records prison rollout changes in
Application Insights and stores the latest updater, but does not keep a complete audit history there.
NOMIS screen writes go directly to Prison API, not the property API. The property API proxies location writes
to Locations Inside Prison, which publishes its own location events and audit/history records. However, the
property API uses client credentials for that downstream call, without forwarding the acting username, so
those records do not fully cover who made the UI change. The UI events provide that attribution; they are
additional to the downstream location records.

---

## View-model builders (`server/utils/`)

Where an API response becomes something a template can render. Keeping this out of the routes is what
makes it unit-testable without an Express app.

| Module | In → out |
| --- | --- |
| `statusTags.ts` | Container status → the one tag palette. Everything below defers to it. |
| `prisonerTimeline.ts` | Timeline items → titles, bylines, expandable detail, status tags. |
| `propertyList.ts` | Establishment list + query params → rows, status tags, pagination, parsed filters, applied-filter tags. |
| `personProperty.ts` | A person's containers → split into held-here vs due-to-transfer-in, with viewer-relative tags; and the returned/transferred tab's rows. |
| `prisonerBanner.ts` | Prisoner detail → the banner, with a fallback when Prisoner Search is unavailable. |
| `containerHistory.ts` | Container events → labels and descriptions. |
| `nomisSplash.ts` | Splash-screen conditions → `NORMAL` / `WARNING` / `BLOCKED`, and back. |
| `addContainer.ts`, `changeContainer.ts`, `removeContainer.ts` | Form parsing, validation and journey state. |
| `utils.ts` | Date and name formatting. |

> **There is one status palette: `statusTags.ts`.** There used to be more than one, and they had drifted
> apart — the same container read as a different colour depending on which screen you were looking at.
> `containerStatusTag` is now the single source, imported by the timeline, the establishment list, the
> person view and the remove journey's result alike, so a colour change lands everywhere at once. Change it
> there, not at a call site. The colours of the statuses property leaves storage with (returned, disposed,
> transferred out, created in error, removed) were set by design for the list's "Property no longer held"
> filter (MAPB-934), which submits those statuses alongside the live ones in the same `status` parameter.

The one genuinely screen-specific tag is *Due for transfer in* (`DUE_FOR_TRANSFER_IN_TAG` in
`propertyList.ts`). It is **viewer-relative** rather than a property of the container: the same box is
"due for transfer in" to the prison expecting it and something else entirely to the prison still holding
it. `isIncomingTo` in `personProperty.ts` decides which, and previous-seal matching keys off the same
judgement — so if you change what counts as incoming, check `matchableContainers` too.

Most of these are registered as Nunjucks filters in `server/utils/nunjucksSetup.ts`.

---

## Auth and roles

Staff sign in through HMPPS Auth (OAuth2 authorisation-code, `passport-oauth2`,
`server/middleware/setUpAuthentication.ts`). Every request re-checks the token against the Token
Verification API. `setUpCurrentUser` decodes the JWT into `res.locals.user`, stripping the `ROLE_` prefix
— so the authority `ROLE_PRISONERPROP__MANAGE` becomes the role `PRISONERPROP__MANAGE`.

| Role | Gates | Middleware |
| --- | --- | --- |
| *(signed in)* | Reading property | `authorisationMiddleware` |
| `PRISONERPROP__MANAGE` | Add / change / remove / combine | `requireManageRole` |
| `PRISONERPROP__ADMIN` | The rollout console | `requireAdminRole` |
| `PRISONERPROP__LOCATION_ADMIN` | Storage-location management | `requireLocationAdminRole` |

`requireActivePrison` sits alongside `requireManageRole` on every write journey. It blocks writes when the
user's active caseload prison isn't switched on in DPS — the rule being that a prison uses DPS **or**
NOMIS for property, never both. The UI hiding a journey is a courtesy; the API enforces it independently.

---

## Views

Nunjucks (`server/utils/nunjucksSetup.ts`), searching `server/views`, `govuk-frontend`,
`@ministryofjustice/frontend` and the DPS components package. `partials/layout.njk` extends the GOV.UK
template and injects the shared DPS header/footer fetched at request time, falling back to a local header
if the component service is unavailable. Assets are cache-busted via the `assetMap` filter reading the
esbuild-generated `assets/manifest.json`.

Components come straight from GOV.UK and MoJ Frontend, with **one** exception:
`views/components/pagination/` (`macro.njk` + `template.njk`) is a **local fork of the MoJ Frontend
`mojPagination` component**, taken so the results line ("Showing 1 to 20 of 43 people") could be
worded for a list that pages by *prisoner* rather than by row. It is imported as `mojPagination` by
`propertyList.njk` and the two `addContainer` search/location pages.

Because it is a fork, two things follow: its params are built by `buildPagination` in
`utils/propertyList.ts` (there is no `paginationComponent.ts` — only
`paginationComponent.test.ts`, which renders the macro to assert the wording), and it does **not**
pick up upstream fixes. Re-check it whenever `@ministryofjustice/frontend` is upgraded.

---

## Testing

- **Unit:** Jest, co-located `*.test.ts` beside almost every module, plus route-level tests using
  `routes/testutils/appSetup.ts`.
- **Integration:** **Playwright** (not Cypress), specs in `integration_tests/specs`, page objects in
  `integration_tests/pages`, with every external API stubbed through **WireMock**
  (`integration_tests/mockApis/`). Run with docker-compose + `npm run start-feature` + `npm run int-test`.

Commands are in the [README](../README.md).

---

## Gaps worth knowing

- **Contributor conventions aren't written down** anywhere in this repo — they live in this doc and in
  code comments only.
- **`server/routes/index.test.ts` is one ~3,000-line file**, even though the routes themselves were split
  into one file per group. If you go looking for `establishmentList.test.ts`, it isn't there. Splitting it
  to mirror the routes is the obvious next tidy-up.
