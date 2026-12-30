"use client";

import { useParams } from "next/navigation";

import { AcademicOfficeView } from "@/components/academic-office-view";

export function OfficeDocumentClient({ initialId }: { initialId?: string }) {
  const params = useParams<{ id?: string }>();
  const resolvedId =
    typeof params?.id === "string" && params.id !== "__shell__"
      ? params.id
      : initialId && initialId !== "__shell__"
        ? initialId
        : "";
  return <AcademicOfficeView key={resolvedId} documentId={resolvedId} />;
}
