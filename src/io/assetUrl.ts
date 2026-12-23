/**
 * Bundled assets are written as "/assets/..." (that form is also what saved projects store).
 * Resolve them against the app's base path so hosting under a subpath works.
 */
export function resolveAssetUrl(url: string, base: string = import.meta.env?.BASE_URL ?? '/'): string {
  return url.startsWith('/assets/') ? base + url.slice(1) : url;
}
