import type { Metadata } from "next";

export const metadata: Metadata = { title: "Cuadernos" };

export default function NotebooksLayout({ children }: { children: React.ReactNode }) {
  return children;
}
