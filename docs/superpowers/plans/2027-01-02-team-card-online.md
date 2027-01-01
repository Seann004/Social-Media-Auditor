# Team card: online first, five rows, View all — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (native). Steps use `- [ ]`.

**Goal:** The Dashboard's Team card (head auditors only) lists online people first, at most 5 rows, with "View all (N)" / "Show less".

**Architecture:** A layout-level hook joins a Supabase Realtime presence channel and writes online user ids to the zustand store. A pure helper orders and cuts the team. DashboardPage renders it.

**Tech Stack:** React 18, zustand, @supabase/supabase-js Realtime presence, Vitest + Testing Library.

**Spec:** the approved plain-language plan (C:\Users\den51\.claude\plans\spicy-moseying-biscuit-of-dca88e00-1b06-4143-828c-1435d9a3c95a.md).

## Global Constraints
- Channel name `team-presence`; presence key = the user's id; track payload `{ userId }`.
- TEAM_CARD_LIMIT = 5.
- Copy: "N online", "View all (N)", "Show less", "No one else online", dot aria-label "Online".
- No database writes; errors go to `console.error` only.

## Review Focus
1. Sign-out in one tab while another tab of the same user is open: the user stays online (presence keys are deduplicated by key, so one tab leaving doesn't remove the key while another tab tracks it). This comes from Supabase, not our code, so it isn't unit-tested.
2. `currentUserId` changes (sign out, then sign in as someone else): the old channel is removed and a new one is joined. Tested.
3. Presence ids for users who are not in the team (admins, deleted users) must not count toward "N online". Tested in the helper.
4. The team has exactly 5 people: no View all control. Tested.
5. A CHANNEL_ERROR status: logged, the list is cleared, nothing thrown. Tested.

### Task 1: store field
- Modify `src/store/useStore.ts`: add `onlineUserIds: string[]` (initial `[]`) and `setOnlineUserIds(ids: string[])`. `logout` also sets `onlineUserIds: []`. Keep it out of the persisted `partialize` state.
- Test `tests/unit/store/useStore.session.test.ts`: "clears the online list on logout".

### Task 2: helper
- Create `src/features/dashboard/teamCard.ts`:
  - `export const TEAM_CARD_LIMIT = 5`
  - `export function teamCardRows<T extends { id: string }>(team: T[], onlineIds: readonly string[], expanded: boolean): { rows: { user: T; online: boolean }[]; onlineCount: number; hasMore: boolean }`
  - Stable ordering: online first, in team order. `hasMore = team.length > TEAM_CARD_LIMIT`.
- Test `tests/unit/features/dashboard/teamCard.test.ts`.

### Task 3: hook
- Create `src/hooks/useTeamPresence.ts`: `export function useTeamPresence(): void`.
  - Reads `currentUserId`. When it's empty, it clears the list and does nothing else.
  - Otherwise `supabase.channel('team-presence', { config: { presence: { key: userId } } })`, `.on('presence', { event: 'sync' }, () => setOnlineUserIds(Object.keys(channel.presenceState())))`, `.subscribe(status => SUBSCRIBED → channel.track({ userId }); CHANNEL_ERROR/TIMED_OUT → console.error + clear)`.
  - Cleanup: `supabase.removeChannel(channel)` and clear the list.
- Mount it in `src/layouts/Layout.tsx` after `useRealtimeGuidelines()`.
- Test `tests/unit/hooks/useTeamPresence.test.tsx`, with a fake channel in the style of `useRealtimeGuidelines.test.tsx`.

### Task 4: Dashboard card
- Modify `src/features/dashboard/pages/DashboardPage.tsx`:
  - the heading row becomes a flex row with "N online";
  - rows come from `teamCardRows`;
  - the avatar sits in a `relative` wrapper with an emerald dot (`ring-2 ring-white`, `aria-label="Online"`, `role="img"`);
  - add "No one else online" when there are no online ids other than the current user;
  - add the button `text-xs text-blue-600 hover:text-blue-700 font-medium`.
- Test `tests/unit/features/dashboard/pages/DashboardPage.test.tsx`. The existing Team test needs a helper for the header's parent.

### Verify
- `npx vitest run tests/unit/features/dashboard tests/unit/hooks tests/unit/store`, `npx tsc --noEmit -p .`
- Browser check as in the approved plan. Commit only these files, with no push.
