"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import type { RegistrationResult } from "@/lib/round-workflow";

const RegistrationReceipt = createContext<{ receipt?: RegistrationResult; setReceipt: (value: RegistrationResult) => void } | null>(null);

export default function RegistrationLayout({ children }: { children: ReactNode }) {
  const [receipt, setReceipt] = useState<RegistrationResult>();
  return <RegistrationReceipt.Provider value={{ receipt, setReceipt }}>{children}</RegistrationReceipt.Provider>;
}

export function useRegistrationReceipt() {
  const context = useContext(RegistrationReceipt);
  if (!context) throw new Error("Registration receipt context is unavailable");
  return context;
}
