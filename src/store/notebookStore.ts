import type { NodePosition, Notebook, TableDef } from '../types';

const STORAGE_KEY = 'query-folio-notebooks-v1';
const ACTIVE_KEY = 'query-folio-active-id-v1';
const REMOVED_STARTER_IDS = new Set([
  'starter-lagos-fintech',
  'starter-harborview-books',
]);

const LAYOUT_ORIGIN_X = 48;
const LAYOUT_ORIGIN_Y = 84;
const LAYOUT_GAP_X = 96;
const LAYOUT_GAP_Y = 64;

export interface CardBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function estimateTableCardSize(table: TableDef): { width: number; height: number } {
  const visibleCols = Math.min(5, Math.max(1, table.columns.length));
  // Matches TableNode minWidth: 320, maxWidth: 460 and column grid minmax(54px, 1fr)
  const colBasedWidth = 56 + visibleCols * 74 + (visibleCols - 1) * 6;
  const headerBasedWidth = 175 + table.name.length * 8.5;
  const width = Math.min(460, Math.max(340, Math.ceil(Math.max(colBasedWidth, headerBasedWidth))));

  // pt-4 (16) + header (~54) + col header (~24) + rows (34px + 6px gap each) + pb-2.5 (10) + border/shadow buffer (14)
  const rowCount = Math.max(1, table.rows.length);
  const height = 16 + 54 + 24 + rowCount * 40 + 24;
  return { width, height };
}

export function estimateResultCardSize(rowCount = 6): { width: number; height: number } {
  const visibleRows = Math.min(9, Math.max(2, rowCount));
  const width = 460;
  const height = 16 + 56 + 24 + Math.min(380, visibleRows * 42 + 12) + 20;
  return { width, height };
}

export function computeAutoLayout(
  tables: TableDef[],
  resultRowCount = 6
): Record<string, NodePosition> {
  const positions: Record<string, NodePosition> = {};
  const maxPerColumn = tables.length <= 2 ? 1 : 2;
  const columnCount = Math.max(1, Math.ceil(tables.length / maxPerColumn));

  let cursorX = LAYOUT_ORIGIN_X;

  for (let col = 0; col < columnCount; col++) {
    const colTables = tables.slice(col * maxPerColumn, (col + 1) * maxPerColumn);
    let maxColWidth = 340;
    let cursorY = LAYOUT_ORIGIN_Y;

    for (const table of colTables) {
      const size = estimateTableCardSize(table);
      positions[table.name] = {
        x: Math.round(cursorX),
        y: Math.round(cursorY),
      };
      maxColWidth = Math.max(maxColWidth, size.width);
      cursorY += size.height + LAYOUT_GAP_Y;
    }

    cursorX += maxColWidth + LAYOUT_GAP_X;
  }

  // Always reserve a clean column to the right for the query result card
  void resultRowCount;
  positions['__result__'] = {
    x: Math.round(cursorX),
    y: LAYOUT_ORIGIN_Y,
  };

  return positions;
}

export function hasOverlappingPositions(
  tables: TableDef[],
  positions: Record<string, NodePosition>,
  options?: { includeResult?: boolean; resultRowCount?: number }
): boolean {
  const boxes: CardBox[] = [];

  for (const table of tables) {
    const pos = positions[table.name];
    if (!pos) return true;
    const size = estimateTableCardSize(table);
    boxes.push({ x: pos.x, y: pos.y, width: size.width, height: size.height });
  }

  if (options?.includeResult) {
    const pos = positions['__result__'];
    if (!pos) return true;
    const size = estimateResultCardSize(options.resultRowCount);
    boxes.push({ x: pos.x, y: pos.y, width: size.width, height: size.height });
  }

  const pad = 20;
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      const overlapX = a.x < b.x + b.width + pad && a.x + a.width + pad > b.x;
      const overlapY = a.y < b.y + b.height + pad && a.y + a.height + pad > b.y;
      if (overlapX && overlapY) return true;
    }
  }

  return false;
}

export function loadNotebooks(): Notebook[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item: unknown): item is Notebook => {
      if (!item || typeof item !== 'object') return false;
      const rec = item as Record<string, unknown>;
      if (rec.isStarter === true) return false;
      if (typeof rec.id === 'string' && REMOVED_STARTER_IDS.has(rec.id)) return false;
      return typeof rec.id === 'string' && Array.isArray(rec.tables);
    });
  } catch {
    return [];
  }
}

export function saveNotebooks(notebooks: Notebook[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(notebooks));
  } catch (err) {
    console.warn('Unable to persist notebooks to localStorage:', err);
  }
}

export function loadActiveNotebookId(notebooks: Notebook[]): string | null {
  try {
    const id = localStorage.getItem(ACTIVE_KEY);
    if (id && notebooks.some((n) => n.id === id)) return id;
  } catch {
    // ignore storage errors
  }
  return null;
}

export function saveActiveNotebookId(id: string | null): void {
  try {
    if (id) {
      localStorage.setItem(ACTIVE_KEY, id);
    } else {
      localStorage.removeItem(ACTIVE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function createNotebookId(): string {
  return `nb-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}
