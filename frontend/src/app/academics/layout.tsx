import type { Metadata } from "next";

export const metadata: Metadata = { title: "Académico" };

export default function AcademicsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
