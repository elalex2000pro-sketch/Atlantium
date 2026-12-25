import {
  BookOpen,
  Calculator,
  Code2,
  FlaskConical,
  FolderKanban,
  Globe,
  GraduationCap,
  Users,
  type LucideIcon,
} from "lucide-react";

const CLASS_ACCENTS = [
  {
    iconClass: "bg-sky-500/12 text-sky-700 dark:bg-sky-400/15 dark:text-sky-300",
    barClass: "bg-sky-500/70 dark:bg-sky-400/70",
  },
  {
    iconClass: "bg-emerald-500/12 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300",
    barClass: "bg-emerald-500/70 dark:bg-emerald-400/70",
  },
  {
    iconClass: "bg-violet-500/12 text-violet-700 dark:bg-violet-400/15 dark:text-violet-300",
    barClass: "bg-violet-500/70 dark:bg-violet-400/70",
  },
  {
    iconClass: "bg-amber-500/12 text-amber-800 dark:bg-amber-400/15 dark:text-amber-300",
    barClass: "bg-amber-500/70 dark:bg-amber-400/70",
  },
  {
    iconClass: "bg-rose-500/12 text-rose-700 dark:bg-rose-400/15 dark:text-rose-300",
    barClass: "bg-rose-500/70 dark:bg-rose-400/70",
  },
  {
    iconClass: "bg-teal-500/12 text-teal-700 dark:bg-teal-400/15 dark:text-teal-300",
    barClass: "bg-teal-500/70 dark:bg-teal-400/70",
  },
] as const;

const CLASS_ICONS: readonly LucideIcon[] = [
  BookOpen,
  GraduationCap,
  FolderKanban,
  Users,
  FlaskConical,
  Calculator,
  Globe,
  Code2,
];

function hashSeed(seed: string): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return hash;
}

export interface ClassIdentity {
  Icon: LucideIcon;
  iconClass: string;
  barClass: string;
}

export function getClassIdentity(id: string, name: string): ClassIdentity {
  const accent = CLASS_ACCENTS[hashSeed(id) % CLASS_ACCENTS.length];
  const Icon = CLASS_ICONS[hashSeed(name.trim().toLowerCase() || id) % CLASS_ICONS.length];
  return {
    Icon,
    iconClass: accent.iconClass,
    barClass: accent.barClass,
  };
}
