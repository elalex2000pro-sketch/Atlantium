import { ClassDetailPageClient } from "./client";

export function generateStaticParams() {
  return [{ id: "__shell__" }];
}

export default function ClassDetailPage() {
  return <ClassDetailPageClient />;
}
