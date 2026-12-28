export interface ReleaseAsset {
  name: string;
  url: string;
  sizeBytes: number;
  sizeLabel: string;
}

export interface ReleaseInfo {
  version: string;
  tag: string;
  publishedAt: string;
  publishedLabel: string;
  releaseUrl: string;
  allReleasesUrl: string;
  notes: string[];
  windows: ReleaseAsset | null;
  macDmg: ReleaseAsset | null;
  macZip: ReleaseAsset | null;
  source: 'github' | 'fallback';
}

const REPO = 'elalex2000pro-sketch/Atlantium-Releases';
const API_URL = `https://api.github.com/repos/${REPO}/releases/latest`;
const ALL_RELEASES_URL = `https://github.com/${REPO}/releases`;

function formatSizeMb(bytes: number): string {
  if (!bytes || bytes <= 0) return 'Instalador directo';
  const mb = Math.round(bytes / (1024 * 1024));
  return `${mb} MB`;
}

function formatDateEs(iso: string): string {
  try {
    return new Intl.DateTimeFormat('es-ES', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(new Date(iso));
  } catch {
    return '';
  }
}

function extractNotes(body: string | null | undefined): string[] {
  if (!body) return [];
  const lines = body
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^[-*]\s+/.test(line))
    .map((line) => line.replace(/^[-*]\s+/, '').trim())
    .filter((line) => line.length > 0 && !/no está firmado|no esta firmado/i.test(line));
  return lines.slice(0, 6);
}

interface GitHubAsset {
  name: string;
  size: number;
  browser_download_url: string;
}

interface GitHubRelease {
  tag_name: string;
  published_at: string;
  html_url: string;
  body?: string | null;
  assets?: GitHubAsset[];
}

function pickAsset(
  assets: GitHubAsset[],
  preferred: RegExp,
  fallback: RegExp
): ReleaseAsset | null {
  const filtered = assets.filter((a) => !/\.blockmap$/i.test(a.name));
  const match =
    filtered.find((a) => preferred.test(a.name)) ??
    filtered.find((a) => fallback.test(a.name)) ??
    null;

  if (!match) return null;
  return {
    name: match.name,
    url: match.browser_download_url,
    sizeBytes: match.size,
    sizeLabel: formatSizeMb(match.size),
  };
}

export const FALLBACK_RELEASE: ReleaseInfo = {
  version: '1.8.0',
  tag: 'v1.8.0',
  publishedAt: '2026-12-11T14:13:33Z',
  publishedLabel: formatDateEs('2026-12-11T14:13:33Z'),
  releaseUrl: `https://github.com/${REPO}/releases/tag/v1.8.0`,
  allReleasesUrl: ALL_RELEASES_URL,
  notes: [
    'Aislamiento completo por cuenta en Biblioteca PDF, pizarras locales, borradores y horarios sincronizados.',
    'Lector PDF más rápido y ligero, con virtualización de páginas y miniaturas y protección reforzada de notas y subrayados.',
    'Copia de seguridad local en .zip desde Ajustes para exportar y restaurar tu Biblioteca PDF y anotaciones.',
    'Aviso de privacidad y borrado definitivo de cuenta y datos propios en Ajustes.',
    'Mejoras en Chat, Aulas, Repaso, Planificador y gestión de almacenamiento en la nube.',
    'App de escritorio actualizada con integración de LibreOffice, inicio automático y conexión en tiempo real más segura.',
  ],
  windows: {
    name: 'Academic-Autopilot-Setup.exe',
    url: `https://github.com/${REPO}/releases/download/v1.8.0/Academic-Autopilot-Setup.exe`,
    sizeBytes: 112797498,
    sizeLabel: '108 MB',
  },
  macDmg: {
    name: 'Academic-Autopilot-1.8.0-mac.dmg',
    url: `https://github.com/${REPO}/releases/download/v1.8.0/Academic-Autopilot-1.8.0-mac.dmg`,
    sizeBytes: 124833562,
    sizeLabel: '119 MB',
  },
  macZip: {
    name: 'Academic-Autopilot-1.8.0-mac.zip',
    url: `https://github.com/${REPO}/releases/download/v1.8.0/Academic-Autopilot-1.8.0-mac.zip`,
    sizeBytes: 124658751,
    sizeLabel: '119 MB',
  },
  source: 'fallback',
};

export async function getLatestRelease(): Promise<ReleaseInfo> {
  try {
    const res = await fetch(API_URL, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'atlantium-website',
      },
      next: { revalidate: 300 },
    });

    if (!res.ok) return FALLBACK_RELEASE;

    const data = (await res.json()) as GitHubRelease;
    if (!data?.tag_name) return FALLBACK_RELEASE;

    const assets = Array.isArray(data.assets) ? data.assets : [];
    const windows = pickAsset(assets, /^Atlantium-Setup\.exe$/i, /\.exe$/i);
    const macDmg = pickAsset(assets, /^Atlantium-.*\.dmg$/i, /\.dmg$/i);
    const macZip = pickAsset(assets, /^Atlantium-.*\.zip$/i, /\.zip$/i);
    const version = data.tag_name.replace(/^v/i, '');
    const parsedNotes = extractNotes(data.body);

    return {
      version,
      tag: data.tag_name,
      publishedAt: data.published_at,
      publishedLabel: formatDateEs(data.published_at),
      releaseUrl: data.html_url || `https://github.com/${REPO}/releases/tag/${data.tag_name}`,
      allReleasesUrl: ALL_RELEASES_URL,
      notes: parsedNotes.length > 0 ? parsedNotes : FALLBACK_RELEASE.notes,
      windows: windows ?? FALLBACK_RELEASE.windows,
      macDmg: macDmg ?? FALLBACK_RELEASE.macDmg,
      macZip: macZip ?? FALLBACK_RELEASE.macZip,
      source: 'github',
    };
  } catch {
    return FALLBACK_RELEASE;
  }
}
