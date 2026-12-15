import axios from 'axios'

export interface UserSearchResult {
    id: string
    _id?: string
    username: string
    profile_pic?: string
    frame_url?: string | null
    elo?: number
}

/**
 * Searches users through the backend `/users/search` route.
 * The backend expects the `q` query parameter and answers with a bare array;
 * a `{ users: [...] }` envelope is still accepted for older servers.
 */
export async function searchUsers(query: string): Promise<UserSearchResult[]> {
    const clean = query.trim()
    if (!clean) return []

    const response = await axios.get('/users/search', { params: { q: clean } })
    const data = response.data
    if (Array.isArray(data)) return data as UserSearchResult[]
    if (Array.isArray(data?.users)) return data.users as UserSearchResult[]
    return []
}

/**
 * Picks the user whose username matches the query exactly (case-insensitive),
 * falling back to the first result when the query has no discriminator.
 */
export function pickSearchMatch(query: string, users: UserSearchResult[]): UserSearchResult | null {
    const wanted = query.trim().toLowerCase()
    const exact = users.find((user) => user.username?.toLowerCase() === wanted)
    if (exact) return exact
    if (wanted.includes('#')) return null
    return users[0] ?? null
}
