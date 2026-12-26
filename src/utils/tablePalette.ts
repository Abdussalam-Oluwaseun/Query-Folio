import type { HighlightTarget, LineageResult, TableDef } from '../types';

export interface TableColorTheme {
  id: string;
  accent: string;
  softBg: string;
  activeBg: string;
  headerText: string;
  softBorder: string;
}

export const TABLE_COLOR_THEMES: TableColorTheme[] = [
  {
    id: 'coral',
    accent: '#DF6441',
    softBg: '#FCEBE4',
    activeBg: '#F9D3C4',
    headerText: '#9C3B1F',
    softBorder: '#E5B4A3',
  },
  {
    id: 'cobalt',
    accent: '#2F6DB5',
    softBg: '#EBF3FC',
    activeBg: '#D2E5FA',
    headerText: '#1E4C80',
    softBorder: '#A9C7EA',
  },
  {
    id: 'emerald',
    accent: '#1F8573',
    softBg: '#E6F5F2',
    activeBg: '#C4E9E2',
    headerText: '#12594C',
    softBorder: '#9ED2C8',
  },
  {
    id: 'plum',
    accent: '#7A4EB8',
    softBg: '#F2ECFA',
    activeBg: '#E0D1F6',
    headerText: '#4F2D80',
    softBorder: '#C7B1E8',
  },
  {
    id: 'amber',
    accent: '#C47F17',
    softBg: '#FDF3E1',
    activeBg: '#F9E0B2',
    headerText: '#7D4E0B',
    softBorder: '#E8C98F',
  },
];

export const ROW_LINEAGE_SWATCHES = [
  '#DF6441',
  '#2F6DB5',
  '#1F8573',
  '#7A4EB8',
  '#C47F17',
  '#C2416C',
  '#4B7A3B',
  '#3A5BA0',
];

export function getTableTheme(index: number): TableColorTheme {
  return TABLE_COLOR_THEMES[index % TABLE_COLOR_THEMES.length];
}

export function getTableThemeMap(tables: TableDef[]): Map<string, TableColorTheme> {
  const map = new Map<string, TableColorTheme>();
  tables.forEach((t, idx) => {
    map.set(t.name, getTableTheme(idx));
  });
  return map;
}

export function buildResultRowBackground(
  participatingThemes: TableColorTheme[],
  isActive: boolean,
  isNullPadded: boolean
): string {
  if (participatingThemes.length === 0) {
    return isActive ? '#E8EDF5' : '#F4F6FA';
  }
  if (participatingThemes.length === 1) {
    const t = participatingThemes[0];
    if (isNullPadded) {
      return `linear-gradient(90deg, ${isActive ? t.activeBg : t.softBg} 0%, ${isActive ? t.activeBg : t.softBg} 68%, #FDF3E1 100%)`;
    }
    return isActive ? t.activeBg : t.softBg;
  }
  const stops = participatingThemes.map((t, idx) => {
    const pct = Math.round((idx / Math.max(1, participatingThemes.length - 1)) * 100);
    return `${isActive ? t.activeBg : t.softBg} ${pct}%`;
  });
  return `linear-gradient(90deg, ${stops.join(', ')})`;
}

export interface CrossTableSelection {
  hasSelection: boolean;
  resultIndices: Set<number>;
  ridsByTable: Record<string, Set<number>>;
  label: string;
}

/**
 * Resolves a hovered or pinned row in EITHER a source table OR a result table
 * into the full set of connected rows across every table and result view.
 */
export function resolveCrossTableSelection(
  target: HighlightTarget | null,
  tables: TableDef[],
  result: LineageResult
): CrossTableSelection {
  const ridsByTable: Record<string, Set<number>> = {};
  for (const t of tables) {
    ridsByTable[t.name] = new Set();
  }
  const resultIndices = new Set<number>();

  if (!target) {
    return {
      hasSelection: false,
      resultIndices,
      ridsByTable,
      label: '',
    };
  }

  if (target.kind === 'result') {
    const row = result.rows.find((r) => r.resultIndex === target.resultIndex);
    resultIndices.add(target.resultIndex);
    if (row && result.lineageSupported) {
      for (const a of result.aliases) {
        for (const rid of row.trace[a.alias] ?? []) {
          ridsByTable[a.tableName]?.add(rid);
        }
      }
    }
    return {
      hasSelection: true,
      resultIndices,
      ridsByTable,
      label: `result row #${target.resultIndex + 1}`,
    };
  }

  // target.kind === 'source'
  ridsByTable[target.tableName]?.add(target.rid);

  if (result.lineageSupported) {
    const matchingAliases = result.aliases.filter((a) => a.tableName === target.tableName);
    for (const row of result.rows) {
      const touchesTarget = matchingAliases.some((a) =>
        (row.trace[a.alias] ?? []).includes(target.rid)
      );
      if (touchesTarget) {
        resultIndices.add(row.resultIndex);
        for (const a of result.aliases) {
          for (const rid of row.trace[a.alias] ?? []) {
            ridsByTable[a.tableName]?.add(rid);
          }
        }
      }
    }
  }

  const matchCount = resultIndices.size;
  return {
    hasSelection: true,
    resultIndices,
    ridsByTable,
    label:
      matchCount > 0
        ? `${target.tableName} #${target.rid} → ${matchCount} result row${matchCount === 1 ? '' : 's'}`
        : `${target.tableName} #${target.rid} (not in result)`,
  };
}
