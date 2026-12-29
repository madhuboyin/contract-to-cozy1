import { createContext, useContext } from 'react';

/** The home an answer's forms upload into. Absent (null) where no home is selected, and then no upload is offered. */
export const UploadHomeContext = createContext<string | null>(null);
export const useUploadHome = () => useContext(UploadHomeContext);
