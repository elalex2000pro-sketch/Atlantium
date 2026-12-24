import type { Metadata } from "next";

export const metadata: Metadata = { title: "Aulas" };

export default function ClassesLayout({ children }: { children: React.ReactNode }) {
  return children;
}
