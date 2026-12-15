"use client";

import { createContext, useContext, useState } from "react";

type Unsaved = { unsaved: boolean; setUnsaved: (value: boolean) => void };

const UnsavedContext = createContext<Unsaved>({ unsaved: false, setUnsaved: () => {} });

/** Lets the review buttons know the editor beside them holds rows the server has not seen. */
export function UnsavedChangesProvider({ children }: { children: React.ReactNode }) {
  const [unsaved, setUnsaved] = useState(false);
  return <UnsavedContext value={{ unsaved, setUnsaved }}>{children}</UnsavedContext>;
}

export function useUnsavedChanges(): Unsaved {
  return useContext(UnsavedContext);
}
