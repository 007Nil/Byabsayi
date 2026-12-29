/**
 * Whether a page should reload to get the build the server has now. Only once for each build: a cache on
 * the way may keep serving the old page, and reloading again would not help.
 */
export function mustReload(pageBuild: string | null, serverBuild: string, reloadedFor: string | null): boolean {
  return pageBuild !== null && pageBuild !== serverBuild && reloadedFor !== serverBuild;
}
