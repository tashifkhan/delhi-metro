/**
 * Builds `catalog.json`, the station and line facts the Worker puts in the
 * HTML of `/station/:code`, `/lines` and `/lines/:code`.
 *
 *   node worker/build-catalog.mjs
 *
 * Everything comes from files in the repository: the offline export
 * (`api/data/offline-export.zip`) and the app's own map (`networkMap.json`).
 * Run it again when either changes. Names and times go through the app's
 * formatters, so a page says the same thing before and after the app loads.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

import { clockTime, stationName } from '../src/utils/format.ts';

const at = (path) => new URL(path, import.meta.url);
const unzip = (name) =>
  execFileSync('unzip', ['-p', at('../../api/data/offline-export.zip').pathname, name], {
    maxBuffer: 64 * 1024 * 1024,
  });

const manifest = JSON.parse(unzip('manifest.json'));
const { lines, stations, routing_graph: graph } = JSON.parse(gunzipSync(unzip('bundle.json.gz'))).sections;
const map = JSON.parse(readFileSync(at('../src/data/networkMap.json'), 'utf8'));

/** "NEW DELHI (Yellow & Airport Line)" to "New Delhi". The page lists the lines anyway. */
const displayName = (name) => stationName(name.replace(/\s*\([^)]*\bline\)\s*$/i, ''));

const tidy = (text) =>
  (text ?? '').replace(/\s+/g, ' ').replace(/\s+,/g, ',').replace(/,(?=\S)/g, ', ').replace(/^[,\s]+|[,\s]+$/g, '');

const isEscalator = (lift) => /escalator/i.test(`${lift.lift_type ?? ''} ${lift.name ?? ''}`);

/** The same reading as `trainTimes` in StationDetailScreen: what the two time tiles show. */
function times(detail) {
  const published = detail.first_last_train;
  if (published && !Array.isArray(published)) {
    const each = Object.values(published);
    const first = each.map((t) => clockTime(t?.first)).filter(Boolean).sort()[0];
    const last = each.map((t) => clockTime(t?.last)).filter(Boolean).sort().at(-1);
    return first && last ? { first, last } : {};
  }
  const opens = clockTime(detail.opening_time);
  const closes = clockTime(detail.closing_time);
  return opens && closes ? { opens, closes } : {};
}

/** Stations either side, per line. The map splits Namo Bharat's depot branch out of the main line. */
function neighbours(code) {
  const out = {};
  for (const line of map.lines) {
    const index = line.stations.indexOf(code);
    if (index < 0) continue;
    const id = line.code.replace(/-AS2$/, '');
    const either = [line.stations[index - 1], line.stations[index + 1]].filter(Boolean);
    out[id] = [...new Set([...(out[id] ?? []), ...either])];
  }
  return out;
}

function parking(detail) {
  return (detail.parkings ?? [])
    .map((lot) => {
      const spaces = [
        [lot.capacity_car, 'cars'],
        [lot.capacity_motorcycle, 'two-wheelers'],
        [lot.capacity_cycle, 'cycles'],
      ]
        .filter(([count]) => Number(count) > 0)
        .map(([count, kind]) => `${Number(count)} ${kind}`)
        .join(', ');
      return [tidy(lot.location), spaces];
    })
    .filter(([where, spaces]) => where || spaces);
}

const walks = {};
for (const walk of graph.walks) {
  const [from, to] = [walk.from, walk.to].map((key) => key.split(':')[1]);
  (walks[from] ??= []).push([to, walk.minutes]);
  (walks[to] ??= []).push([from, walk.minutes]);
}

const catalog = {
  // The day the operators were asked. Pages print it next to the facts.
  date: manifest.generated_at.slice(0, 10),
  aliases: {},
  lines: lines.map((line) => ({
    code: line.line_code,
    network: line.network,
    color: line.primary_color_code,
    // The app's own list leaves these out too.
    listed: line.show_in_frontend !== false,
    stations: line.stations,
  })),
  stations: {},
};

for (const { code, codes, name, network, latitude, longitude, coordinates_approximate, detail } of stations) {
  for (const alias of Object.values(codes).flat()) {
    if (alias !== code) catalog.aliases[alias] = code;
  }
  const lifts = detail.lifts ?? [];
  catalog.stations[code] = {
    name: displayName(name),
    network,
    lines: lines.filter((line) => line.stations.includes(code)).map((line) => line.line_code),
    next: neighbours(code),
    type: detail.station_type ?? undefined,
    interchange: detail.interchange || undefined,
    // Interpolated positions are good enough to draw a map, not to publish.
    at: coordinates_approximate ? undefined : [latitude, longitude],
    ...times(detail),
    gates: detail.gates.map((gate) => [gate.gate_name.replace(/^Gate No\.\s*/i, 'Gate '), tidy(gate.location)]),
    lifts: lifts.filter((lift) => !isEscalator(lift)).length,
    escalators: lifts.filter(isEscalator).length,
    parking: parking(detail),
    facilities: [...new Set((detail.stations_facilities ?? []).map((group) => group.kind).filter(Boolean))],
    walk: walks[code],
  };
}

for (const alias of Object.keys(catalog.aliases)) {
  if (catalog.stations[alias]) throw new Error(`${alias} is both a station and another station's old code`);
}

// One record per line, so a refresh shows up in a diff as the stations that changed.
const block = (entries) => entries.map((entry) => `    ${entry}`).join(',\n');
const text = `{
  "date": ${JSON.stringify(catalog.date)},
  "aliases": ${JSON.stringify(catalog.aliases)},
  "lines": [
${block(catalog.lines.map((line) => JSON.stringify(line)))}
  ],
  "stations": {
${block(Object.entries(catalog.stations).map(([code, station]) => `${JSON.stringify(code)}: ${JSON.stringify(station)}`))}
  }
}
`;
JSON.parse(text);
writeFileSync(at('./catalog.json'), text);
console.log(`${catalog.lines.length} lines, ${stations.length} stations, ${text.length} bytes, data from ${catalog.date}`);
