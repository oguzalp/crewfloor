'use client';
import { createContext, useContext } from 'react';

type RunListActions = {
  /** Shows the list over the run where the window has no room for both. */
  show: () => void;
  /** Loads the server's pages again: a run was archived or restored. */
  reload: () => void;
};
export const RunListContext = createContext<RunListActions>({ show: () => {}, reload: () => {} });
export const useRunList = () => useContext(RunListContext);
