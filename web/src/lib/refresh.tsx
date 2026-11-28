import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';

interface Refresh {
  key: number;
  refresh: () => void;
}

const RefreshContext = createContext<Refresh>({ key: 0, refresh: () => {} });

// One app-wide refresh signal: the header button (and any successful action)
// bumps `key`, and every data hook lists it as a dependency.
export function RefreshProvider({ children }: { children: ReactNode }) {
  const [key, setKey] = useState(0);
  const refresh = useCallback(() => setKey((k) => k + 1), []);
  const value = useMemo(() => ({ key, refresh }), [key, refresh]);
  return <RefreshContext.Provider value={value}>{children}</RefreshContext.Provider>;
}

export function useRefresh(): Refresh {
  return useContext(RefreshContext);
}
