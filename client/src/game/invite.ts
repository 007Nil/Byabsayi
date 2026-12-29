/** The address that opens this page with the room's code filled in. It keeps the path the game is served at. */
export function inviteLink(roomCode: string, page: Pick<Location, 'origin' | 'pathname'> = location): string {
  return `${page.origin}${page.pathname}?room=${roomCode}`;
}
