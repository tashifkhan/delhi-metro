# Changelog

All notable changes to **Delhi NCR Metro** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.12.0] - 2026-12-26

- When current line status can't be fetched, Plan, Network and Alerts say so and show when it was last known. Alerts used to say every line was running normally from an old copy.
- Delhi trips show the platform and the train's direction again, and a trip with a change shows the right arrival time.
- Fares, station pages and alerts that couldn't be refreshed are marked as saved copies, with the time they were saved.
- Reversing a trip or changing a station no longer shows the old trip's fare while the new one loads.
- Links to Noida stations open without flashing an error first.
- The station picker opens and filters faster, and switching a setting no longer redraws every open screen.
- The website opens faster. On a slow phone, Plan shows in about 3 seconds instead of 5, and station and line pages show their text before the app has loaded.
- On the website, station search works after the connection drops, and losing signal during an update no longer leaves a blank page.
- Every station and line has its own web page, title and link preview, and search engines can find them. Broken links say so.
- The API runs in Mumbai and answers repeat requests from a cache. Fares, line status, parking and notices have an age limit, after which you get an error instead of an old answer.
- The API docs list every endpoint with real responses, and the playground works again.

## [1.11.2] - 2026-12-18

- On Android 14 and later, swipe back from Settings to preview Plan behind it. Drag back to the edge to cancel, or release to return to Plan.

## [1.11.1] - 2026-12-01

- On Android, swipe back from the app's main screen to preview the home screen before you leave.

## [1.11.0] - 2026-11-28

- The near-me button on the map finds your closest station in the Android and iOS apps too. It used to only recentre the map there. The app asks for location while it's open, never in the background.
- ncr-metro.tashif.codes/api and the Swagger docs at /api/docs link the web app and the Android app.
- Opening dmrc-rest-api.vercel.app in a browser now takes you to ncr-metro.tashif.codes. The apps keep calling the API there as before.

## [1.10.3] - 2026-11-27

- Pinching to zoom keeps the spot between your fingers in place. Lifting one finger before the other used to shift the map, often upwards.

## [1.10.2] - 2026-11-27

- Panning and pinching the map stays smooth on 120 Hz phones. Station names used to make every redraw copy a screen-sized image once per name; now the phone's graphics chip draws the map and nothing redraws while your finger is down.
- A quick swipe keeps the map gliding and slowing down. Touch it to stop.
- Dragging or pinching past the edge of the detailed map shows the whole network's lines, rivers and stations instead of blank space. The detail fills in when the map stops.

## [1.10.1] - 2026-11-27

- Panning and pinching the network map no longer lags. The map handles touch on the UI thread and skips drawing anything off screen.
- The official map zooms a smaller preview, so pinching stays smooth. Save map still saves the full-size file.
- On the website, pinching or Ctrl+scrolling over a map zooms the map, not the page. Scrolling past a station's map moves the page as before.
- About shows the API address, ncr-metro.tashif.codes/api, and tapping it opens the docs.

## [1.10.0] - 2026-11-26

- Wide windows, tablets and foldables use one navigation rail instead of swapping to a separate desktop layout. The rail stays put while pages change, and a window that shrinks back to phone width returns to the bottom tabs without losing the open page.
- Settings sits in that rail, so it opens from Plan, Map, Network, Saved and Alerts.
- The app rotates with the device. Portrait is no longer locked.

## [1.9.0] - 2026-11-25

- Plan journeys across Delhi Metro, Noida Metro, Namo Bharat and Meerut Metro. See the fare and booking option for each operator you ride.
- Download an offline pack for station details, timetables, maps and new journey estimates without a connection.
- Browse the interactive map with terrain and waterways across the NCR corridors. Official maps have their own picker.
- Use the new Plan, Map, Network, Saved and Alerts tabs. Save trips and places, and start from saved places with Android launcher shortcuts.
- Choose Studio, Material or Plain in Appearance. Fade transitions keep the tabs centered.
- Download an Android APK for your phone's architecture. The offline pack carries the detailed maps separately.

## [1.8.1] — 2026-11-15

### Changed

- Station names on the network map sit beside the track instead of on it. Each name takes the spot that crosses the fewest lines, and ordinary stops show when zoomed out if they have room. The default view names about 40 stations, up from 9.
- Details on the map's station sheet opens the station page with everything showing, so there's no second "More details" tap.

### Fixed

- Near me picked a station from whatever position the browser answered with first, which on a laptop can be a Wi-Fi or IP guess kilometres off. It now waits up to 8 seconds for a precise fix and only picks a station when the fix is within 1 km. Otherwise the map shows how accurate your position is and says why no station was picked.
- The whole From and To card opens the station picker. Before, only the station name did.

## [1.8.0] — 2026-11-15

### Added

- Book tickets on WhatsApp from a journey. A trip that crosses from Delhi Metro to Noida Metro gets one numbered step per operator, in riding order, because the two don't share tickets. The chat opens with "Hi"; the stations are picked again inside WhatsApp.
- A network map drawn from station coordinates, with pan and pinch zoom, station search, names at every zoom, and a sheet for the selected station with first and last train, facilities, and Route from here. The official DMRC and NMRC maps are one tap away behind the image button.
- Journey results show the trip on the network map, the other lines faded, the walk between operators dotted.
- Station pages open on the station's spot on the map, then a short summary. Platforms, gates, lifts, parking, nearby places and the rest sit behind More details.
- Next stops on each line from a station page, and facility, parking and nearby details the app was receiving but never showed.
- `GET /api/v1/{dmrc|nmrc}/maps/layout` returns where each station sits on the operator's official map. The API only asks Gemini to read the map again when the image changes, and streams progress so the app can say it's working. Noida is on; Delhi is off because its coordinates come from DMRC.
- Saved page animation preferences in Appearance.

### Changed

- New Material You design across the app. Colours are generated from the theme seed, so dark mode uses tonal surfaces instead of pure black, and the web build uses Roboto Flex.
- Plan leads with "Where are you headed today?", the from and to fields share one panel with a floating swap button, and a "Lines right now" strip shows every line's status.
- Route results lead with the trip, its time, fare, changes and stops, a note when two tickets are needed, and a timeline with folded intermediate stops. Shortest and Fewer changes moved here from Plan.
- Lines are grouped by operator, and each line page draws its stations along one continuous rail with interchange chips.
- Alerts open with a one-line service summary and line chips, and notices read in sentence case.
- Station rows lead with a slim line-colour bar in place of the train tiles.
- Loading screens use the Material 3 expressive loading indicator, and the station sheet on the map shows placeholders while its details load.
- Station names read in title case everywhere, and times drop their seconds.
- A new app mark for the website, sidebar and home-screen icons: two lines crossing at an interchange.

### Fixed

- Journey results counted the destination as a change between trains.
- Opening a shared route or line link no longer shows "Choose departure" or a blank line page.
- The API found DMRC's small map preview instead of the full network map after DMRC renamed the file.

## [1.7.0] — 2026-11-08

### Added

- Lines, line station lists, station pages, alerts, and the journeys already planned stay available when the network fails. The screen says when it is showing a saved copy.
- The Delhi network map still opens with no signal. It ships inside the app.

### Changed

- The web build ships one icon font instead of nineteen, and the Delhi map is a WebP. The exported site is about 4.2 MB, down from about 10 MB.
- Station search keeps a prepared index and filters it on each keystroke. The saved station list no longer stores facility details it never shows.
- Catalog JSON is cached at the edge for five minutes. Journey plans are not.

## [1.6.0] — 2026-09-11

### Added

- Installable web build: manifest, icons, service worker, and a row that opens the browser's own install prompt. On iOS, where there is no such prompt, the same row spells out the Safari share-sheet steps.
- Android download and iOS "coming soon" rows on the web, in About, at the foot of the mobile home screen, and in the desktop sidebar.
- Offline web support for the app shell and its bundles. The worker never answers a request for live metro data from the cache.
- A Haptics option in Appearance that silences all feedback, saved with the rest of the settings.
- The web page tints the browser chrome — status bar, overscroll, and the home-indicator strip — in the app theme from the first paint.

### Changed

- Routine navigation, selection and button presses no longer vibrate. Switches, long presses and operation results keep a single light pulse.

## [1.5.2] — 2026-09-08

### Added

- Progressive haptic feedback across navigation, selection, primary actions, and operation outcomes.
- Android native haptic presets, duplicate-pulse suppression, and silent web/background behavior.
- Haptic coverage for map zoom and double-tap gestures, route planning outcomes, refresh, retry, and map saving.

### Fixed

- Repeated selections stay quiet, route results no longer announce cached placeholder data, and denied map-save permissions no longer report success.

## [1.5.1] — 2026-09-01

### Added

- API docs also served from the app's own domain at `/api`, with `/api/playground`, `/api/docs` and `/api/redoc` alongside the site.

### Fixed

- Release workflow now uses Node 24 so `eas-cli` installs correctly. The v1.5.0 tag failed on Node 20 with `engine node >=22 required`.
- Browser navigations to `/api/...` returned the web app instead of the API. The static-asset SPA fallback answers `Sec-Fetch-Mode: navigate` requests before the Worker runs, so the proxied paths now set `run_worker_first`.
- A base URL ending in `/api` no longer builds `/api/api/v1/...`; `normalizeApiBaseUrl` now strips `/api` as well as `/api/vX`.

## [1.5.0] — 2026-09-01

### Added

- **Web target.** The Expo app now builds for the browser and is live at
  [ncr-metro.tashif.codes](https://ncr-metro.tashif.codes), served by a
  Cloudflare Worker (`app/wrangler.jsonc`) that also reverse-proxies
  `/api/*` to the backend so the page talks to a single origin.
- `bun run build:web`, `preview:web`, and `deploy:web` in `app/`.
- **About screen**, reached from an info button on the home masthead: what the
  app reads from each operator, links to the source and API docs, a privacy
  note, and the running app version and API origin.

### Changed

- Renamed `mobile/` to `app/` and updated all path references, workflows, and docs.
- Rebranded docs landing to **Delhi NCR Metro** and refreshed README with a build-on API guide.
- The web build resolves its API base from the page origin when
  `EXPO_PUBLIC_API_BASE_URL` is unset; native still falls back to the deployed
  API.
- Storage repositories persist to `localStorage` on web instead of SQLite, and
  the metro map downloads through the browser instead of the photo library.
  Native behaviour is unchanged.

### Fixed

- Stop the bottom tab labels from being clipped: they no longer shrink below
  their line height when React Navigation's item padding overflows the bar.
- Centre the network switcher in the app bar instead of pinning it to the top
  edge.
- Replace the browser's default focus ring on web with a themed one shown only
  for keyboard focus.

### Documentation

- Unslopped and rewrote `docs/` with sentence case and human voice, removed non-project guides.

## [1.4.1] — 2026-07-29

### Fixed

- Centre stack titles correctly on iOS when the network switcher is shown, without clipping or overflowing the switcher.
- Allow long header titles to shrink slightly before ellipsising when space is tight.
- Tighten compact network switcher spacing so the control fits cleanly in the app bar.
- Restore the default home tab (journey planner) instead of opening on the map.

### Changed

- Clarify that the network switcher only appears on operator-scoped screens (alerts and map), not on cross-network journey planning.

## [1.4.0] — 2026-07-28

### Added

- **Noida Metro (NMRC)** as a first-class network: stations, line info, map, and service notices scraped from the public NMRC site.
- **Network switcher** to move between Delhi Metro and Noida Metro, with the choice persisted locally.
- **Cross-network journeys** that stitch DMRC and NMRC at the Sector 52 / Sector 51 footbridge, including a transfer walk leg.
- Per-network **fare breakdown** and a clear **separate tickets** flag when a trip needs two operators.
- Operator marks on station and line UI, plus a refreshed network map asset.
- Save the metro map to the photo library via `expo-media-library`.
- API domain packages for DMRC and NMRC, plus interchange and multi-network planner coverage tests.

### Changed

- Renamed the app shell to **Delhi NCR Metro**.
- Nest DMRC routes and services under operator packages; extend the v2 planner for `network` selection and combined plans.
- Scope station search, popular routes, and query caches by network where appropriate.

### Documentation

- Research notes for the NMRC HTML planner flow.
- Backend guide and READMEs updated for dual-network endpoints and transfer behaviour.

## [1.3.0] — 2026-07-28

### Added

- Journey planning through the **v2 Sarthi-backed planner**, with richer legs (platform, direction, distance, applicable fare).
- Automatic fallback to the legacy DMRC planner when Sarthi is unavailable, kept transparent in the UI.
- Station crosswalk so either upstream’s codes can resolve.
- Flattened API layout (domain routes, services, schemas, shared clients).

### Fixed

- Corporate-page notice slug resolution limited to real DMRC `/pages` (and `link_to_file`) targets so expand only opens genuine detail pages.

### Changed

- Mobile plans call `GET /api/v2/journeys/plan` per strategy instead of the dual v1 complete payload.
- Normalize the API origin so v1 notices/maps and the v2 planner share one base.

## [1.2.1] — 2026-07-26

### Fixed

- Notice slug extraction for nested DMRC corporate URLs.
- Open-on-site fallback when notification detail HTML is unavailable.
- Production API packaging for Vercel (ignore/requirements) so deploys only ship the API.

## [1.2.0] — 2026-07-26

### Added

- Full **network map discovery** from the DMRC frontend JS bundle.
- Expandable **notification detail** with sanitized corporate-page HTML.
- Material 3 **motion tokens**, tab focus animation, and intent-based **haptics**.
- Shared stack headers with slide push transitions.

### Fixed

- Pin Reanimated / Expo packages to SDK 54–compatible ranges.
- Load maps with `expo-image`, clearer errors, and retry.
- Keep Material You dark tonal surfaces; pure black only when AMOLED is on.

### Changed

- Motion and haptic polish across home, search, journey results, and station detail.

## [1.1.1] — 2026-07-25

### Added

- Appearance settings: theme mode, palettes, AMOLED, contrast.
- Card, Reveal, and Material 3 Switch primitives.
- Persistent appearance preferences in SQLite.

### Changed

- Screen and card polish against the appearance design system.

## [1.1.0] — 2026-07-25

### Added

- Editable journey endpoints on results.
- New themed app icon.
- Design tokens (fills, contrast, shape) and shared Touchable / StationListSkeleton primitives.

### Changed

- Shared components and tabs restyled with the design system.

## [1.0.1] — 2026-04-16

### Fixed

- Patch release for early production install and backend connectivity issues.

## [1.0.0] — 2026-04-16

### Added

- Initial public release: journey planner, station search, line status, network map, and service alerts for Delhi Metro.

[Unreleased]: https://github.com/tashifkhan/delhi-metro/compare/v1.11.2...HEAD
[1.11.2]: https://github.com/tashifkhan/delhi-metro/compare/v1.11.1...v1.11.2
[1.11.1]: https://github.com/tashifkhan/delhi-metro/compare/v1.11.0...v1.11.1
[1.11.0]: https://github.com/tashifkhan/delhi-metro/compare/v1.10.3...v1.11.0
[1.10.3]: https://github.com/tashifkhan/delhi-metro/compare/v1.10.2...v1.10.3
[1.10.2]: https://github.com/tashifkhan/delhi-metro/compare/v1.10.1...v1.10.2
[1.10.1]: https://github.com/tashifkhan/delhi-metro/compare/v1.10.0...v1.10.1
[1.10.0]: https://github.com/tashifkhan/delhi-metro/compare/v1.9.0...v1.10.0
[1.9.0]: https://github.com/tashifkhan/delhi-metro/compare/v1.8.1...v1.9.0
[1.8.1]: https://github.com/tashifkhan/delhi-metro/compare/v1.8.0...v1.8.1
[1.8.0]: https://github.com/tashifkhan/delhi-metro/compare/v1.7.0...v1.8.0
[1.7.0]: https://github.com/tashifkhan/delhi-metro/compare/v1.6.0...v1.7.0
[1.5.2]: https://github.com/tashifkhan/delhi-metro/compare/v1.5.1...v1.5.2
[1.5.1]: https://github.com/tashifkhan/delhi-metro/compare/v1.5.0...v1.5.1
[1.5.0]: https://github.com/tashifkhan/delhi-metro/compare/v1.4.1...v1.5.0
[1.4.1]: https://github.com/tashifkhan/delhi-metro/compare/v1.4.0...v1.4.1
[1.4.0]: https://github.com/tashifkhan/delhi-metro/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/tashifkhan/delhi-metro/compare/v1.2.1...v1.3.0
[1.2.1]: https://github.com/tashifkhan/delhi-metro/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/tashifkhan/delhi-metro/compare/v1.1.1...v1.2.0
[1.1.1]: https://github.com/tashifkhan/delhi-metro/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/tashifkhan/delhi-metro/compare/v1.0.1...v1.1.0
[1.0.1]: https://github.com/tashifkhan/delhi-metro/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/tashifkhan/delhi-metro/releases/tag/v1.0.0
