/** The size of one page of the poster wall on a member profile. A remainder of up to 48 comes in one page, so none holds only a few posters. */
export const WALL_PAGE = 36
export const WALL_WHOLE = 48
export const wallPageSize = (remaining: number) => (remaining <= WALL_WHOLE ? remaining : WALL_PAGE)
