import type { MetroLine, MetroNetwork } from '../types';

/**
 * Whether a line's published status means trains are running as usual.
 *
 * Each operator words it differently: DMRC says "Normal Service", NCRTC says
 * "Operational". Anything else is treated as a disruption worth showing.
 */
const RUNNING = new Set(['normal service', 'normal', 'operational', 'running', 'running normally']);

export function isLineNormal(status: string | null | undefined): boolean {
  return RUNNING.has((status ?? '').trim().toLowerCase());
}

interface LinesAnswer {
  data?: MetroLine[];
  /** When each operator answered. One that never did is missing. */
  parts?: Partial<Record<MetroNetwork, { savedAt: number; fromCache: boolean }>>;
  isFetching: boolean;
}

/**
 * What can be said about service right now.
 *
 * Only a live answer counts. Yesterday's "normal" is not an all-clear, and an
 * operator that couldn't be reached is not running normally just because its
 * lines are missing from the list.
 */
export function serviceNow(
  lines: LinesAnswer,
  operators: readonly MetroNetwork[],
  names: Record<MetroNetwork, string>,
) {
  const { data = [], parts = {} } = lines;
  const unknown = operators.filter((network) => parts[network]?.fromCache !== false);
  const isCurrent = (line: MetroLine) => parts[line.network ?? 'dmrc']?.fromCache === false;

  let gap: string | null = null;
  if (unknown.length > 0) {
    gap =
      unknown.length === operators.length
        ? "Current line status isn't available."
        : `Current status isn't available for ${unknown.map((network) => names[network]).join(' or ')}.`;
    const times = unknown.flatMap((network) => parts[network]?.savedAt ?? []);
    if (times.length > 0) {
      const when = new Date(Math.min(...times)).toLocaleString(undefined, {
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
      });
      gap += ` Last known ${when}.`;
    }
  }

  return {
    /** Lines with a problem now. */
    disrupted: data.filter(
      (line) =>
        line.show_in_frontend !== false &&
        operators.includes(line.network ?? 'dmrc') &&
        isCurrent(line) &&
        !isLineNormal(line.status),
    ),
    /** Which status isn't known, and since when. Null when every operator answered. */
    gap,
    /** The request that would fill the gap is still out. */
    checking: gap !== null && lines.isFetching,
    isCurrent,
    /** Some operators answered, so there is something to say about their lines. */
    partlyKnown: unknown.length > 0 && unknown.length < operators.length,
  };
}
