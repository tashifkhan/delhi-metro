# Titles, page text and search

The app draws itself in the browser, so the export is one HTML file with an empty
`#root`. The Cloudflare Worker fills that file in for each address before sending it.

| File | Role |
| --- | --- |
| `src/seo/pageMeta.ts` | Address and title of every page. The Worker and the web app both use it. |
| `src/seo/documentTitle.web.ts` | Keeps the tab title and canonical link right as you move around the app. |
| `worker/site.ts` | Description, text, JSON-LD and status for each page, and the sitemap. |
| `worker/catalog.json` | Station and line facts. Generated, do not edit. |
| `worker/build-catalog.mjs` | Writes `catalog.json`. |
| `public/robots.txt`, `public/_headers`, `public/social/` | Served as they are. |

## Rules

- The text is visible. It sits inside `#root` until React replaces it, and it only
  states what the app shows. Do not hide it from browsers or add claims for search
  engines. Only the installed app skips it.
- Codes in an address work in either case. The canonical link is always upper case.
- `navigationLinking` parses addresses for the app and the Worker, so an address is a
  page here exactly when the app has a screen for it. Keep native modules out of
  `linking.ts`, since the Worker loads it.
- The Worker never calls an operator to build a page. Pages print the date of the
  saved data.
- Trips, saved items and settings are `noindex`.
- `robots.txt` must not block `/api/`. The app's pages load their data from it, and a
  crawler that cannot fetch it sees an error.

## Adding a screen

The Worker finds screens through `src/navigation/linking.ts`, so a new one opens
straight away. Give it a title in `pageMeta.ts` and an entry in `site.ts`.
`tests/site.test.cjs` fails until it has one.

## Refreshing the station data

Run this after `api/data/offline-export.zip` or `src/data/networkMap.json` changes, and
commit the result.

```bash
node worker/build-catalog.mjs
```

A station or line missing from the catalogue answers 404 but still opens the app, which
may know it from the live API.

## Checking

```bash
node --test tests/site.test.cjs tests/worker.test.cjs
bun run build:web && bun run preview:web
curl -s localhost:8787/station/RCK
```
