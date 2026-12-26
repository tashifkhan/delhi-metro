/**
 * The address and title of every page.
 *
 * The Worker writes these into the HTML it returns and the web app sets them
 * again as you move around, so both read them from here. This file holds no
 * station data: each side passes in the names it has.
 */

export const SITE_URL = 'https://ncr-metro.tashif.codes';
export const SITE_NAME = 'Delhi NCR Metro';

/** Names riders use. The two Blue Lines and the extensions need telling apart in a title. */
const LINE_NAMES: Record<string, string> = {
  LN1: 'Red Line',
  LN2: 'Yellow Line',
  LN3: 'Blue Line',
  LN4: 'Blue Line (Vaishali branch)',
  LN5: 'Green Line',
  LN6: 'Violet Line',
  LN7: 'Pink Line',
  LN7EXTN: 'Pink Line extension',
  LN8: 'Magenta Line',
  LN8EXTN: 'Magenta Line extension',
  LN9: 'Grey Line',
  LN10: 'Airport Express',
  LN11: 'Rapid Metro',
  LN12: 'Dhaula Kuan foot-overbridge',
  AQUA: 'Aqua Line',
  RRTS: 'Namo Bharat',
  MRTS: 'Meerut Metro',
};

export function lineName(code: string): string {
  return LINE_NAMES[code] ?? code;
}

/** With the operator in front, for a title read out of context. */
export function fullLineName(code: string): string {
  if (code === 'AQUA') return 'Noida Metro Aqua Line';
  if (code === 'LN11') return 'Rapid Metro Gurugram';
  return code.startsWith('LN') ? `Delhi Metro ${lineName(code)}` : lineName(code);
}

export function joinNames(names: string[]): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** ['LN2', 'LN3', 'LN4'] to "Yellow and Blue Line". Branches and extensions fold into their line. */
export function lineNames(codes: string[]): string {
  const names = [...new Set(codes.map((code) => lineName(code).replace(/ (extension|\(.*\))$/, '')))];
  const colours = names.filter((name) => name.endsWith(' Line')).map((name) => name.slice(0, -' Line'.length));
  const others = names.filter((name) => !name.endsWith(' Line'));
  return joinNames([...(colours.length ? [`${joinNames(colours)} Line`] : []), ...others]);
}

export interface StationRef {
  name: string;
  /** Codes of the lines that stop here. */
  lines: string[];
}

export interface PageParams {
  stationCode?: string;
  lineCode?: string;
  fromCode?: string;
  toCode?: string;
}

function stationTitle({ name, lines }: StationRef): string {
  if (lines.length === 0) return `${name} metro station`;
  if (lines.every((code) => code === 'RRTS' || code === 'MRTS')) return `${name} ${lineNames(lines)} station`;
  return `${name} metro station, ${lineNames(lines)}`;
}

/** Search results cut a title at about 60 characters, so a long one drops the site name. */
function branded(title: string): string {
  const full = `${title} | NCR Metro`;
  return full.length <= 60 ? full : title;
}

const FIXED: Record<string, [path: string, title: string]> = {
  Home: ['/', 'Delhi Metro route, fare and timings planner'],
  MetroMap: ['/map', 'Delhi Metro map with Noida and Namo Bharat'],
  Network: ['/lines', 'Delhi Metro lines and stations'],
  Notifications: ['/notifications', 'Delhi Metro service status and notices'],
  Saved: ['/saved', 'Saved trips'],
  Settings: ['/settings', 'Settings'],
  OfflineData: ['/settings/offline', 'Offline data'],
  Appearance: ['/settings/appearance', 'Appearance'],
  About: ['/about', 'About the app and its data'],
};

const segment = (value: string | undefined) => encodeURIComponent(value ?? '');

/**
 * `screen` is the route name in `src/navigation/linking.ts`. A station or a
 * trip opens under several tabs, and all of them share one address here. The
 * path is null for a screen with no entry above, so that it never claims to be
 * another page.
 */
export function pageMeta(
  screen: string,
  params: PageParams,
  station: (code: string) => StationRef,
): { path: string | null; title: string } {
  switch (screen) {
    case 'StationDetail': {
      const code = params.stationCode ?? '';
      return { path: `/station/${segment(code)}`, title: branded(stationTitle(station(code))) };
    }
    case 'LineStations': {
      const code = params.lineCode ?? '';
      return { path: `/lines/${segment(code)}`, title: branded(`${fullLineName(code)} stations and interchanges`) };
    }
    case 'JourneyResults': {
      const { fromCode = '', toCode = '' } = params;
      return {
        path: `/journey/${segment(fromCode)}/${segment(toCode)}`,
        title: branded(`${station(fromCode).name} to ${station(toCode).name} by metro`),
      };
    }
    default: {
      if (!FIXED[screen]) return { path: null, title: SITE_NAME };
      const [path, title] = FIXED[screen];
      return { path, title: branded(title) };
    }
  }
}
