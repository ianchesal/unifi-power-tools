import { createContext, useContext } from 'react';

export const PaletteContext = createContext<{ open: () => void } | null>(null);

// null outside the shell (e.g. a page rendered alone in a test).
export function useCommandPalette(): { open: () => void } | null {
  return useContext(PaletteContext);
}
