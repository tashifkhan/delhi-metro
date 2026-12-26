# Installable web app

The web build installs to a home screen or a desktop dock. Everything it needs
lives in `public/`, which `expo export` copies into `dist/` untouched.

| File | Role |
| --- | --- |
| `public/index.html` | The HTML template Expo fills in. Links the manifest and the touch icon, stashes the install prompt, registers the worker. |
| `public/manifest.webmanifest` | Name, colours, icons, and the three shortcuts. |
| `public/sw.js` | Service worker. Makes the app installable and keeps it usable underground. |
| `public/icons/` | 192px and 512px icons, plus the 180px `apple-touch-icon`. |
| `src/hooks/usePwaInstall.ts` | Whether this browser can install, and how. |
| `src/components/web/GetTheApp.tsx` | The rows the user actually taps. |

## The template

Expo's Metro export writes the title, description, theme colour and bundle
script into an HTML template, and generates no manifest. `public/index.html` is
that template, which the exporter prefers over its own copy, so the manifest
link and the Apple meta tags are declared there by hand.

Keep `%WEB_TITLE%`, `%LANG_ISO_CODE%` and the `#root` element in it. Without
the first two the exporter has nothing to substitute. Without `#root` the page
loads and renders nothing. The Worker also looks for the title, the description
and `#root` when it fills in a page, see `docs/seo.md`.

## Installing

`beforeinstallprompt` fires before the app bundle has parsed, and the event
object is the only way to open the install dialog. An inline script in the
template catches it, cancels it, and stores it on `window`. `usePwaInstall`
reads that on mount and watches for later ones. Cancelling also hides Chrome's
own install bar, so the app's row is the only place that offers to install.

iOS has no such API. Safari installs only through its share sheet, so
`needsManualInstall` switches the iOS row's subtitle to the two taps that do
it. That row keeps saying a native build is still to come, because the
installed web app is not one.

## The service worker

A browser will not offer an install without a worker that handles fetches. This
one caches by what a response is worth offline.

- `/_expo/static/*`, `/assets/*` and `/icons/*` come from the cache first. They
  are content-hashed, so a hit is the right file once its type checks out. A
  missing file used to be answered with the front page and a 200, and old caches
  may hold that as a script. The worker drops such an entry and fetches again.
- Navigations go to the network and are not stored. Offline, the stored copy of
  `/` answers all of them, since every client-side route runs the same app. A
  small script in that copy drops the front page's text when the address is
  another page.
- That copy is refreshed on install and after each page load, and only once every
  script and font it names is stored. If the signal drops halfway through a new
  version, the previous one keeps working. Only an install downloads files for
  this. Otherwise the page's own downloads are used.
- `/api/*` is never cached and never intercepted. The app keeps its own copy
  of the catalogs and the journeys it already planned, and says on screen
  when it is showing that copy. A cached response here would arrive with a
  success status, and the app would present it as live.

The template skips registration on Metro's dev ports (8081, 19006), because a
worker holding a dev bundle outlives the session that created it.
`bun run preview:web` serves the real export through Wrangler on 8787 and does
register, so test installing there.

Do not rename `CACHE` in `public/sw.js` when the caching rules change. The
activate handler deletes every cache with another name, bundles included, and
anyone who goes offline before the next page load is left with a blank app.

## Two downloads

The page loads Plan first. Every other screen, with the map, Reanimated and the
gesture handler, is a second file called `laterScreens-*.js`.
`src/navigation/screens.web.tsx` fetches it once the browser is idle, or
straight away when the address is any page other than `/`.

`build:web` ends by naming the second file and the icon font in `index.html`
(`scripts/list-web-chunks.cjs`), so a worker that stores the files the page
names has them all. The worker also caches it when the page fetches it. If the file
can't be fetched, the screen says so and offers a reload.

`build:web` ends with `scripts/check-web-build.cjs`, which reads the exported
files and fails when the first download is over its size budget or holds worklet
source. `deploy:web` runs `build:web`, so a build that fails is never published.

Add a screen to `laterScreens.ts` and to both `screens` files. Import it
directly from a navigator and it moves into the first download, along with
everything it uses.

## Icons

Generated from `assets/icon.png` and flattened onto the adaptive icon's
background colour, so no edge is transparent. Android crops a maskable icon to
its own shape, and transparent corners come out as notches. The train mark sits
inside the central 80% that every mask keeps.

## Verification

Run `node --test tests/pwa.test.cjs` from `app` for the manifest fields, the
icons it names, the template placeholders, the prompt hand-off between the
template and the hook, and the worker's caching rules. Then
`bun run preview:web` and check Application → Manifest and → Service Workers in
the browser's dev tools.
