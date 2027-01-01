import { createContext, useContext } from 'react';
import type { createAddPreferences } from '../../services/addPreferences';

/**
 * The Add button's memory (services/addPreferences.ts) and a way back to the
 * space picker from an open Add expense form, shared by the tabs and the space screen.
 */
export type AddFlow = {
  prefs: ReturnType<typeof createAddPreferences>;
  /** Closes nothing itself: the caller closes its form, then the picker opens. */
  changeSpace(): void;
};

export const AddFlowContext = createContext<AddFlow | null>(null);
export const useAddFlow = () => useContext(AddFlowContext);
