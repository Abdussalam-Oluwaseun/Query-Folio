import { createContext, useContext } from 'react';
import type { HighlightTarget } from '../../types';
import type { CrossTableSelection } from '../../utils/tablePalette';

export interface CanvasHighlightContextValue {
  selection: CrossTableSelection;
  pinnedTarget: HighlightTarget | null;
  onHoverSourceRow: (tableName: string, rid: number | null) => void;
  onTogglePinSourceRow: (tableName: string, rid: number) => void;
  onHoverResultRow: (idx: number | null) => void;
  onTogglePinResultRow: (idx: number) => void;
}

const EMPTY_SELECTION: CrossTableSelection = {
  hasSelection: false,
  resultIndices: new Set<number>(),
  ridsByTable: {},
  label: '',
};

const noop = () => {};

export const CanvasHighlightContext = createContext<CanvasHighlightContextValue>({
  selection: EMPTY_SELECTION,
  pinnedTarget: null,
  onHoverSourceRow: noop,
  onTogglePinSourceRow: noop,
  onHoverResultRow: noop,
  onTogglePinResultRow: noop,
});

export function useCanvasHighlight(): CanvasHighlightContextValue {
  return useContext(CanvasHighlightContext);
}
