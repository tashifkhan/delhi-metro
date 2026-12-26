/**
 * What the Worker puts into the app shell for each address.
 *
 * The app draws everything in the browser, so its HTML used to be the same
 * empty page everywhere: one title, no text, and 200 for any address. This
 * fills in the title, the share tags and the page's text before it is sent.
 *
 * The text goes inside `#root`, in view. People read it while the bundle
 * loads, and React replaces it on its first render. It is for readers first,
 * so it may only state what the app itself shows, and it comes from
 * `catalog.json` rather than a call to an operator.
 */

import { navigationLinking } from '../src/navigation/linking';
import {
  fullLineName,
  joinNames,
  lineName,
  lineNames,
  pageMeta,
  SITE_NAME,
  SITE_URL,
  type PageParams,
} from '../src/seo/pageMeta';
import data from './catalog.json';

interface Station {
  name: string;
  network: string;
  lines: string[];
  next: Record<string, string[]>;
  type?: string;
  at?: number[];
  opens?: string;
  closes?: string;
  first?: string;
  last?: string;
  gates: string[][];
  lifts: number;
  escalators: number;
  parking: string[][];
  facilities: string[];
  walk?: [code: string, minutes: number][];
}

interface Line {
  code: string;
  network: string;
  color: string;
  listed: boolean;
  stations: string[];
}

const catalog = data as unknown as {
  date: string;
  aliases: Record<string, string>;
  lines: Line[];
  stations: Record<string, Station>;
};

const STATIONS = new Map(Object.entries(catalog.stations));
const ALIASES = new Map(Object.entries(catalog.aliases));
const LINES = new Map(catalog.lines.map((line) => [line.code, line]));
const LISTED_LINES = catalog.lines.filter((line) => line.listed);

const OPERATORS: [network: string, name: string][] = [
  ['dmrc', 'Delhi Metro'],
  ['nmrc', 'Noida Metro'],
  ['ncrtc', 'Namo Bharat and Meerut Metro'],
];

const DATA_DATE = new Date(`${catalog.date}T00:00:00Z`).toLocaleDateString('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

export interface Page {
  status: 200 | 404;
  title: string;
  description: string;
  /** Null on an address that should not be anyone's canonical. */
  canonical: string | null;
  index: boolean;
  /** False when no code in the app could show this address. */
  app: boolean;
  body: string;
  graph: object[];
}

// ---------------------------------------------------------------------------
// Routes, read from the app's own linking config so the two cannot disagree.
// ---------------------------------------------------------------------------

type Parse = Record<string, (value: string) => string>;
type Screens = Record<string, string | { path?: string; parse?: Parse; screens?: Screens }>;
type Route = { screen: string; parts: string[]; parse?: Parse };

function flatten(screens: Screens, parent: string[] = []): Route[] {
  return Object.entries(screens).flatMap(([screen, config]) => {
    const path = typeof config === 'string' ? config : (config.path ?? '');
    const parts = [...parent, ...path.split('/').filter(Boolean)];
    if (typeof config === 'string') return [{ screen, parts }];
    return config.screens ? flatten(config.screens, parts) : [{ screen, parts, parse: config.parse }];
  });
}

export const ROUTES = flatten((navigationLinking.config?.screens ?? {}) as Screens);

function decode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

function matchRoute(pathname: string): { screen: string; params: PageParams } | null {
  const parts = pathname.split('/').filter(Boolean).map(decode);
  for (const route of ROUTES) {
    if (route.parts.length !== parts.length) continue;
    if (!route.parts.every((part, i) => part.startsWith(':') || part === parts[i])) continue;
    const params: Record<string, string> = {};
    route.parts.forEach((part, i) => {
      const name = part.slice(1);
      if (part.startsWith(':')) params[name] = route.parse?.[name]?.(parts[i]) ?? parts[i];
    });
    return { screen: route.screen, params };
  }
  return null;
}

// ---------------------------------------------------------------------------
// HTML
// ---------------------------------------------------------------------------

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (text: string) => text.replace(/[&<>"']/g, (char) => ENTITIES[char]);

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const list = (items: string[]) => (items.length ? `<ul>${items.map((item) => `<li>${item}</li>`).join('')}</ul>` : '');
const section = (title: string, body: string) => (body ? `<section><h2>${title}</h2>${body}</section>` : '');

const resolve = (code: string) => ALIASES.get(code) ?? code;
const nameOf = (code: string) => STATIONS.get(resolve(code))?.name ?? code;
const stationRef = (code: string) => ({ name: nameOf(code), lines: STATIONS.get(resolve(code))?.lines ?? [] });

const stationLink = (code: string) => `<a href="/station/${encodeURIComponent(code)}">${esc(nameOf(code))}</a>`;
const swatch = (line: Line) => `<i style="background:${line.color}"></i>`;
const lineLink = (line: Line) => `${swatch(line)}<a href="/lines/${line.code}">${esc(lineName(line.code))}</a>`;
const ends = (line: Line) => [line.stations[0], line.stations[line.stations.length - 1]];

function lineList(): string {
  return OPERATORS.map(([network, name]) => {
    const rows = LISTED_LINES.filter((line) => line.network === network).map((line) => {
      const [from, to] = ends(line);
      return `${lineLink(line)}<span>${esc(nameOf(from))} to ${esc(nameOf(to))}, ${line.stations.length} stations</span>`;
    });
    return section(name, list(rows));
  }).join('');
}

const dated = `<p class="n">Saved on ${DATA_DATE}. The app loads the current details.</p>`;

function breadcrumbs(...trail: [name: string, path: string][]): object {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: [[SITE_NAME, '/'] as [string, string], ...trail].map(([name, path], i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name,
      item: SITE_URL + path,
    })),
  };
}

type Content = Pick<Page, 'description' | 'body' | 'graph'> & { index?: boolean };

const HOME_DESCRIPTION =
  'Plan a trip on Delhi Metro, Noida Metro, Namo Bharat and Meerut Metro. Routes, fares, changes, and first and last trains. Free, with no account.';

const FIXED: Record<string, () => Content> = {
  Home: () => ({
    description: HOME_DESCRIPTION,
    body:
      `<h1>${SITE_NAME}</h1>` +
      '<p>Plan a trip across Delhi Metro, Noida Metro, Namo Bharat and Meerut Metro. Choose two stations to see the route, the fare, where to change, and the first and last train.</p>' +
      '<p><a href="/lines">Lines and stations</a> <a href="/map">Map</a> <a href="/notifications">Service status</a> <a href="/about">About</a> <a href="/api">API</a></p>' +
      lineList(),
    graph: [
      { '@type': 'WebSite', '@id': `${SITE_URL}/#website`, name: SITE_NAME, alternateName: 'NCR Metro', url: `${SITE_URL}/` },
      {
        '@type': 'WebApplication',
        name: SITE_NAME,
        url: `${SITE_URL}/`,
        description: HOME_DESCRIPTION,
        image: `${SITE_URL}/social/app.png`,
        applicationCategory: 'TravelApplication',
        operatingSystem: 'Any',
        browserRequirements: 'Requires JavaScript',
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'INR' },
      },
    ],
  }),

  MetroMap: () => ({
    description:
      'One map of every Delhi Metro, Noida Metro, Namo Bharat and Meerut Metro line. Zoom in, find the station nearest you, and open any station or start a trip from it.',
    body:
      '<h1>Metro map</h1><p>Every line in Delhi NCR on one map. Zoom in, find the station nearest you, and open a station or start a trip from it.</p>' +
      lineList(),
    graph: [breadcrumbs(['Map', '/map'])],
  }),

  Network: () => ({
    description: `All ${LISTED_LINES.length} lines and ${STATIONS.size} stations on Delhi Metro, Noida Metro, Namo Bharat and Meerut Metro, with the ends of each line and every stop in order.`,
    body:
      `<h1>Lines and stations</h1><p>${LISTED_LINES.length} lines and ${STATIONS.size} stations across Delhi NCR.</p>` +
      lineList() +
      OPERATORS.map(([network, name]) => {
        const codes = [...STATIONS].filter(([, station]) => station.network === network).map(([code]) => code);
        codes.sort((a, b) => nameOf(a).localeCompare(nameOf(b), 'en'));
        return section(`${name} stations`, `<p class="w">${codes.map(stationLink).join(' ')}</p>`);
      }).join(''),
    graph: [
      breadcrumbs(['Lines and stations', '/lines']),
      {
        '@type': 'ItemList',
        itemListElement: LISTED_LINES.map((line, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          name: fullLineName(line.code),
          url: `${SITE_URL}/lines/${line.code}`,
        })),
      },
    ],
  }),

  Notifications: () => ({
    description:
      'Which Delhi Metro, Noida Metro and Namo Bharat lines are running normally right now, and the latest passenger notices from DMRC, NMRC and NCRTC.',
    body: '<h1>Service status and notices</h1><p>Lines with a disruption, and the latest passenger notices from DMRC, NMRC and NCRTC. Both load live.</p>',
    graph: [breadcrumbs(['Service status', '/notifications'])],
  }),

  About: () => ({
    description:
      'Where NCR Metro gets its routes, fares and train times, what stays on your device, and links to the source code and the API.',
    body:
      '<h1>About NCR Metro</h1><p>Plan trips across Delhi Metro, Noida Metro, Namo Bharat and Meerut Metro. Download the offline pack to use maps, station details and estimated routes without a connection.</p>' +
      section(
        'Where the data comes from',
        list([
          "Delhi Metro: DMRC's own website API and the Delhi Metro Sarthi service.",
          "Noida Metro: NMRC's public passenger pages.",
          'Namo Bharat and Meerut Metro: NCRTC, which runs both services.',
        ]) + '<p>NCR Metro is an independent app. Check with the operator for current service information.</p>',
      ) +
      section('Links', list(['<a href="https://github.com/tashifkhan/delhi-metro">Source code</a>', '<a href="/api">API docs</a>'])),
    graph: [breadcrumbs(['About', '/about'])],
  }),

  Saved: () => privatePage('Saved trips', 'The trips and places you saved. They are kept on this device.'),
  Settings: () => privatePage('Settings', 'Theme, haptics and offline data for this device.'),
  OfflineData: () => privatePage('Offline data', 'Download the pack that lets the app work without a connection.'),
  Appearance: () => privatePage('Appearance', 'Theme and colours for this device.'),
};

/** Pages with nothing on them for anyone but the person using this browser. */
function privatePage(title: string, text: string): Content {
  return { description: text, body: `<h1>${title}</h1><p>${text}</p>`, graph: [], index: false };
}

function linePage(line: Line): Content {
  const name = fullLineName(line.code);
  const [from, to] = ends(line).map(nameOf);
  const changes = (code: string) => (STATIONS.get(code)?.lines ?? []).filter((other) => other !== line.code);
  // Namo Bharat and Meerut Metro share their track, so sharing a stop there is not a place to change.
  const rows = line.stations.map((code) => {
    const others = line.network === 'ncrtc' ? [] : changes(code);
    return stationLink(code) + (others.length ? `<span>Change for ${esc(joinNames(others.map(lineName)))}</span>` : '');
  });
  const interchanges = rows.filter((row) => row.includes('Change for')).length;
  const summary = `${plural(line.stations.length, 'station')} from ${from} to ${to}${interchanges ? `, with ${plural(interchanges, 'interchange')}` : ''}`;
  return {
    description: `${name}: ${summary}. Every stop in order, and where to change.`,
    body: `<h1>${swatch(line)}${esc(name)}</h1><p>${esc(summary)}.</p><ol>${rows.map((row) => `<li>${row}</li>`).join('')}</ol>${dated}`,
    graph: [
      breadcrumbs(['Lines and stations', '/lines'], [name, `/lines/${line.code}`]),
      {
        '@type': 'ItemList',
        name: `${name} stations`,
        numberOfItems: line.stations.length,
        itemListElement: line.stations.map((code, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          name: nameOf(code),
          url: `${SITE_URL}/station/${encodeURIComponent(code)}`,
        })),
      },
    ],
    index: line.listed,
  };
}

const TYPES: Record<string, string> = { Elevated: 'an elevated', Underground: 'an underground', 'At Grade': 'a ground-level' };

function stationPage(code: string, station: Station): Content {
  const { name, lines, next, opens, closes, first, last, gates, parking, facilities } = station;
  const change = station.network !== 'ncrtc' && lines.length > 1;
  const kind = `${TYPES[station.type ?? ''] ?? 'a'} ${change ? 'interchange' : 'station'}`;
  const service = station.network === 'dmrc' ? 'Delhi Metro ' : station.network === 'nmrc' ? 'Noida Metro ' : '';
  const intro = `${name} is ${kind} on the ${service}${lineNames(lines)}.`;
  const hours = opens ? `Opens ${opens}, closes ${closes}.` : first ? `First train ${first}, last train ${last}.` : '';
  const counts = [
    gates.length && plural(gates.length, 'gate'),
    station.lifts && plural(station.lifts, 'lift'),
    station.escalators && plural(station.escalators, 'escalator'),
    parking.length && 'parking',
  ].filter((part): part is string => Boolean(part));
  const has = counts.length ? `${joinNames(counts)}.` : '';

  const nearby = Object.entries(next).map(([line, codes]) => {
    const known = LINES.get(line);
    return `${known ? lineLink(known) : esc(lineName(line))}<span>${codes.length > 1 ? 'Between' : 'Next to'} ${codes.map(stationLink).join(' and ')}</span>`;
  });
  const walks = (station.walk ?? []).map(([to, minutes]) => {
    const other = STATIONS.get(to);
    return `${stationLink(to)}<span>${esc(other ? lineNames(other.lines) : '')}, about ${minutes} minutes on foot</span>`;
  });
  const pairs = (rows: string[][]) => list(rows.map(([a, b]) => esc(a || b) + (a && b ? `<span>${esc(b)}</span>` : '')));

  return {
    // The code keeps two short descriptions apart when little else is known.
    description: [intro, hours, has && has[0].toUpperCase() + has.slice(1), `Station code ${code}.`].filter(Boolean).join(' '),
    body:
      `<h1>${esc(name)}</h1><p>${esc(intro)} Station code ${esc(code)}.</p>` +
      (hours ? `<p><b>${esc(hours)}</b></p>` : '') +
      section('Next stops', list(nearby)) +
      section('Walk to', list(walks)) +
      section('Gates', pairs(gates)) +
      section(
        'Lifts and escalators',
        station.lifts + station.escalators
          ? `<p>${joinNames([station.lifts && plural(station.lifts, 'lift'), station.escalators && plural(station.escalators, 'escalator')].filter((part): part is string => Boolean(part)))}.</p>`
          : '',
      ) +
      section('Facilities', facilities.length ? `<p>${esc(facilities.join(', '))}</p>` : '') +
      section('Parking', pairs(parking)) +
      dated,
    graph: [
      breadcrumbs(['Lines and stations', '/lines'], [name, `/station/${encodeURIComponent(code)}`]),
      {
        '@type': lines.includes('RRTS') ? 'TrainStation' : 'SubwayStation',
        name,
        url: `${SITE_URL}/station/${encodeURIComponent(code)}`,
        identifier: code,
        ...(station.at && { geo: { '@type': 'GeoCoordinates', latitude: station.at[0], longitude: station.at[1] } }),
      },
    ],
  };
}

function missing(app: boolean): Page {
  const text = app
    ? 'This station or line is not in our saved list. If it opened recently, the app may still find it.'
    : 'There is no page at this address.';
  return {
    status: 404,
    title: 'Page not found | NCR Metro',
    description: text,
    canonical: null,
    index: false,
    app,
    body: `<h1>Page not found</h1><p>${text}</p><p><a href="/">Plan a trip</a> <a href="/lines">Lines and stations</a> <a href="/map">Map</a></p>`,
    graph: [],
  };
}

/**
 * Where a station link with an old code should go, or null when it is current.
 * Delhi Metro's planner has its own codes for three stations, and the station
 * page cannot load them.
 */
export function currentAddress(pathname: string): string | null {
  const route = matchRoute(pathname);
  if (route?.screen !== 'StationDetail') return null;
  const code = ALIASES.get(route.params.stationCode ?? '');
  return code ? pathname.replace(/[^/]+\/?$/, encodeURIComponent(code)) : null;
}

/** The page at an address. Never null: an unknown address is a page too, with a 404. */
export function pageAt(pathname: string): Page {
  const route = matchRoute(pathname);
  if (!route) return missing(false);

  const { screen, params } = route;
  let content: Content;
  if (screen === 'StationDetail') {
    const code = params.stationCode ?? '';
    const station = STATIONS.get(code);
    if (!station) return missing(true);
    content = stationPage(code, station);
  } else if (screen === 'LineStations') {
    const line = LINES.get(params.lineCode ?? '');
    if (!line) return missing(true);
    content = linePage(line);
  } else if (screen === 'JourneyResults') {
    // Tens of thousands of pairs, and the answer comes from a live planner, so
    // there is nothing here to index. The title still makes a good link preview.
    const [from, to] = [params.fromCode ?? '', params.toCode ?? ''];
    if (!STATIONS.has(resolve(from)) || !STATIONS.has(resolve(to))) return missing(true);
    content = {
      description: `Route, fare, changes and train times from ${nameOf(from)} to ${nameOf(to)}.`,
      body: `<h1>${esc(nameOf(from))} to ${esc(nameOf(to))}</h1><p>Finding the route from ${stationLink(resolve(from))} to ${stationLink(resolve(to))}.</p>`,
      graph: [],
      index: false,
    };
  } else {
    // A screen added to the app without an entry above still opens, but with
    // no address of its own and out of search. A test asks for the entry.
    content = FIXED[screen]?.() ?? { description: SITE_NAME, body: `<h1>${SITE_NAME}</h1>`, graph: [], index: false };
  }

  const { path, title } = pageMeta(screen, params, stationRef);
  return { status: 200, app: true, title, canonical: path === null ? null : SITE_URL + path, index: true, ...content };
}

export const HAS_CONTENT = new Set([...Object.keys(FIXED), 'StationDetail', 'LineStations', 'JourneyResults']);

/**
 * System colours follow the `color-scheme` the boot script sets from the stored
 * theme, in browsers without `light-dark()` too. The installed app opens
 * without the text, the way apps do.
 */
const STYLE =
  '#prerender{box-sizing:border-box;width:100%;height:100%;overflow:auto;padding:32px 20px 64px;font:16px/1.6 "Roboto Flex",system-ui,sans-serif;color:CanvasText}' +
  '#prerender main{max-width:680px;margin:0 auto}#prerender h1{font-size:30px;line-height:1.2;margin:0 0 12px}#prerender h2{font-size:18px;margin:28px 0 8px}#prerender p{margin:0 0 12px}' +
  '#prerender a{color:LinkText;color:light-dark(#0a4a9c,#a9c7ff);margin-right:12px}#prerender ul,#prerender ol{margin:0;padding:0;list-style:none}#prerender li{padding:8px 0;border-bottom:1px solid #8884}' +
  '#prerender li a{margin-right:0}#prerender span{display:block;font-size:14px;opacity:.8}#prerender i{display:inline-block;width:12px;height:12px;border-radius:3px;margin-right:10px}#prerender .w a{display:inline-block}#prerender .n{font-size:14px;opacity:.8;margin-top:24px}' +
  '@media (display-mode:standalone){#prerender{display:none}}';

export function headTags(page: Page): string {
  const [title, description, image] = [esc(page.title), esc(page.description), `${SITE_URL}/social/app.png`];
  const tags = [
    page.index ? '' : '<meta name="robots" content="noindex">',
    page.canonical && `<link rel="canonical" href="${esc(page.canonical)}"><meta property="og:url" content="${esc(page.canonical)}">`,
    `<meta property="og:type" content="website"><meta property="og:site_name" content="${SITE_NAME}"><meta property="og:locale" content="en_IN">`,
    `<meta property="og:title" content="${title}"><meta property="og:description" content="${description}">`,
    `<meta property="og:image" content="${image}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">`,
    '<meta property="og:image:alt" content="Delhi NCR Metro, beside a map of its lines"><meta name="twitter:card" content="summary_large_image">',
    // `<` is escaped so no name in the data can close the script element.
    page.graph.length &&
      `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': page.graph }).replace(/</g, '\\u003c')}</script>`,
    `<style>${STYLE}</style>`,
  ];
  return tags.filter(Boolean).join('');
}

/**
 * Offline, the service worker answers every address with its copy of `/`. The
 * script drops that copy's text and canonical link when they belong to another
 * page, before either is seen.
 */
export function rootHtml(page: Page, pathname: string): string {
  return (
    `<div id="prerender" data-path="${esc(pathname)}"><main>${page.body}</main></div>` +
    "<script>(function(){var p=document.getElementById('prerender');if(p.getAttribute('data-path')===location.pathname)return;p.remove();var c=document.querySelector('link[rel=canonical]');if(c)c.remove()})()</script>"
  );
}

export function sitemap(): string {
  const fixed = ['/', '/map', '/lines', '/notifications', '/about', '/api', '/api/playground'];
  const dated = [
    ...LISTED_LINES.map((line) => `/lines/${line.code}`),
    ...[...STATIONS.keys()].map((code) => `/station/${encodeURIComponent(code)}`),
  ];
  const url = (path: string, date?: string) =>
    `<url><loc>${SITE_URL}${path}</loc>${date ? `<lastmod>${date}</lastmod>` : ''}</url>`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[
    ...fixed.map((path) => url(path)),
    ...dated.map((path) => url(path, catalog.date)),
  ].join('\n')}\n</urlset>\n`;
}
