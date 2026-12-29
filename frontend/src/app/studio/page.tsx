"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export default function StudioRedirect() {
  const router = useRouter();

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const mode = params.get("mode");
    router.replace(mode === "audio" ? "/notebooks" : "/files#materiales-anteriores");
  }, [router]);

  return null;
}
