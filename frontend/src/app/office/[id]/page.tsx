import { OfficeDocumentClient } from "./client";

export const metadata = { title: "Editor de documentos" };

export function generateStaticParams() {
  return [{ id: "__shell__" }];
}

export default function OfficeDocumentPage({ params }: { params: { id: string } }) {
  return <OfficeDocumentClient initialId={params.id} />;
}
