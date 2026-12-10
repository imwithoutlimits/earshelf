import { createContext, useContext } from 'react';
export type Overlay = { t: 'well'; id: string } | { t: 'passage'; key: string; wellId?: string; reflectOnOpen?: boolean } | { t: 'memorize'; key: string } | { t: 'search' } | { t: 'player' } | { t: 'journeys' } | { t: 'journey'; id: string } | { t: 'journeyDay'; id: string; day: number };
export interface Nav { go: (o: Overlay) => void; back: () => void; save: (keys: string[]) => void; newWell: () => void; toast: (m: string) => void; tab: (t: 'home' | 'wells' | 'activity' | 'profile') => void }
export const NavCtx = createContext<Nav>(null as unknown as Nav);
export const useNav = () => useContext(NavCtx);
