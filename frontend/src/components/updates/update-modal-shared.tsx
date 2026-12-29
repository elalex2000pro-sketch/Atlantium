"use client";

import { UPDATE_REPO } from "@/lib/app-update";

export type Phase =
  | "hidden"
  | "available"
  | "downloading"
  | "ready"
  | "installing"
  | "done"
  | "current"
  | "error";

export const CHECK_DELAY_MS = 2400;
export const DOWNLOAD_DURATION_MS = 5600;

export const PRIMARY_UPDATE_BUTTON_CLASS =
  "h-10 rounded-2xl bg-[#0A84FF] px-5 text-[13px] text-white shadow-[0_12px_28px_-12px_rgba(10,132,255,0.85),inset_0_1px_0_rgba(255,255,255,0.28)] hover:bg-[#0077ED]";

export function getTrustedReleaseUrl(
  candidate: string | null | undefined,
  version: string,
): string | null {
  if (candidate) {
    try {
      const parsed = new URL(candidate);
      if (
        parsed.protocol === "https:" &&
        parsed.hostname === "github.com" &&
        parsed.pathname.startsWith(`/${UPDATE_REPO}/releases`)
      ) {
        return parsed.href;
      }
    } catch {
      // Ignorar URL no válida.
    }
  }
  if (!version) return null;
  return `https://github.com/${UPDATE_REPO}/releases/tag/v${version}`;
}
