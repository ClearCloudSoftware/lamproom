/**
 * The project box image table: the analyst reports toolchains (`analysis.ts`); only this table names an image.
 * No Node imports: the pages use it.
 */
import type { Toolchain } from './analysis.ts';

export const LANGUAGES = ['node', 'python', 'dotnet', 'rust', 'go', 'java', 'c'] as const;
export type Language = (typeof LANGUAGES)[number];

export const LANGUAGE_LABEL: Record<Language, string> = { node: 'Node', python: 'Python', dotnet: '.NET', rust: 'Rust', go: 'Go', java: 'Java', c: 'C/C++' };

/** A Docker image reference: what the override may name (the table's images pass it too). No `://`: a URL is not one. */
export const IMAGE_REF = /^(?!.*:\/\/)[a-z0-9][a-z0-9._\/:@-]{0,254}$/i;
export const IMAGE_REF_ERROR = 'an image reference such as python:3.12-slim or ghcr.io/org/image@sha256:…';

/** A version the table will put into an image tag: digits and dots only, so a repo cannot steer the tag. */
export const PLAIN_VERSION = /^\d+(\.\d+){0,2}$/;

/** Per language: the image for a version, and for none. Node is the kit's own: no project image. */
const TABLE: Record<Exclude<Language, 'node'>, { image: (v: string) => string; fallback: string }> = {
  python: { image: (v) => `python:${v}-slim`, fallback: 'python:3.13-slim' },
  dotnet: { image: (v) => `mcr.microsoft.com/dotnet/sdk:${v}`, fallback: 'mcr.microsoft.com/dotnet/sdk:9.0' },
  rust: { image: (v) => `rust:${v}-slim`, fallback: 'rust:1-slim' },
  go: { image: (v) => `golang:${v}`, fallback: 'golang:1' },
  java: { image: (v) => `eclipse-temurin:${v}-jdk`, fallback: 'eclipse-temurin:21-jdk' },
  c: { image: (v) => `gcc:${v}`, fallback: 'gcc:14' },
};

/**
 * The image for a project's toolchains: the first one that is not Node (Node alone needs none), the rest reported.
 * null: no project image, the run uses `lamproom:cli`.
 */
export function imageFor(toolchains: Toolchain[]): { image: string; from: Toolchain; others: Toolchain[] } | null {
  const rest = toolchains.filter((t) => t.language !== 'node');
  const from = rest[0];
  if (!from || from.language === 'node') return null;
  const row = TABLE[from.language];
  // Java's legacy 1.8 is release 8: the tag is the major. .NET tags are N.0, never a bare N. A C/C++ version is
  // the language standard (17), not gcc's: the default.
  const v = from.version;
  const version = from.language === 'c' ? null : from.language === 'java' ? v?.replace(/^1\.(?=\d)/, '') : from.language === 'dotnet' && v && /^\d+$/.test(v) ? `${v}.0` : v;
  const image = version && PLAIN_VERSION.test(version) ? row.image(version) : row.fallback;
  return { image, from, others: rest.slice(1) };
}
