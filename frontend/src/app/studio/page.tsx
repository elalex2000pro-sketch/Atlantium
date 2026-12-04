import { redirect } from "next/navigation";

export default function StudioRedirect({
  searchParams,
}: {
  searchParams?: { mode?: string | string[] };
}) {
  const mode = searchParams?.mode;
  redirect(mode === "audio" || (Array.isArray(mode) && mode[0] === "audio")
    ? "/notebooks"
    : "/files#materiales-anteriores");
}
