'use client';
import { createContext, useContext } from 'react';

/** The files in the run's changes, and how to open one there from the conversation (#223). */
export type RunFiles = { paths: string[]; open: (path?: string) => void };

export const RunFilesContext = createContext<RunFiles>({ paths: [], open: () => {} });
export const useRunFiles = () => useContext(RunFilesContext);

/** The changed file a tool named: tools give absolute paths, a diff paths inside the project. */
export const changedFile = (paths: string[], file: string) =>
  paths.find((p) => file === p || file.endsWith(`/${p}`));
