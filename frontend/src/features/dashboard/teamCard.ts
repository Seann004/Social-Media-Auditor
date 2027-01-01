/** How many people the Dashboard's Team card shows before "View all". */
export const TEAM_CARD_LIMIT = 5

export interface TeamCardRow<T> {
  user: T
  online: boolean
}

export interface TeamCard<T> {
  rows: TeamCardRow<T>[]
  /** Online people who are in this team (ids of others, such as admins, are ignored). */
  onlineCount: number
  /** More people than the limit, so the card offers "View all" / "Show less". */
  hasMore: boolean
}

/** Orders the team online-first (each group keeps its order) and cuts it to the limit unless opened. */
export function teamCardRows<T extends { id: string }>(
  team: readonly T[],
  onlineIds: readonly string[],
  expanded: boolean,
): TeamCard<T> {
  const online = new Set(onlineIds)
  const marked = team.map((user) => ({ user, online: online.has(user.id) }))
  const ordered = [...marked.filter((r) => r.online), ...marked.filter((r) => !r.online)]
  const hasMore = team.length > TEAM_CARD_LIMIT
  return {
    rows: expanded || !hasMore ? ordered : ordered.slice(0, TEAM_CARD_LIMIT),
    onlineCount: marked.filter((r) => r.online).length,
    hasMore,
  }
}
