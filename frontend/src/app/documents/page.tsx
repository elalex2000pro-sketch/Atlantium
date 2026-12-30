import { Suspense } from "react";
import { DocumentsView } from "@/components/documents-view";
import { ViewLoading } from "@/components/view-loading";

// El layout ya añade "· Atlantium"; repetirlo duplicaba el título.
export const metadata = { title: "Documentos" };

export default function DocumentsPage() {
  return (
    <Suspense fallback={<ViewLoading label="Cargando documentos…" />}>
      <DocumentsView />
    </Suspense>
  );
}
