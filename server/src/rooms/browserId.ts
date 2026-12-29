/** The random name a browser gives itself: see BrowserIdentity in shared/. */
export const BROWSER_ID = /^[0-9a-f]{32}$/;

/** How many removed browsers one room remembers. The oldest are forgotten first. */
export const MAX_REMOVED = 50;
