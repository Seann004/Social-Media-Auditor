import { request } from '../../lib/db'
import type { ChangeEffects, HeadWork, Work, WorkChange } from './types'

const put = (method: 'POST' | 'PUT', body: WorkChange): RequestInit => ({ method, body: JSON.stringify(body) })

export const fetchWork = (projectId: string): Promise<Work> => request<Work>(`/projects/${projectId}/work`)

/** What the change would do. Nothing is saved. */
export const previewWork = (projectId: string, change: WorkChange): Promise<ChangeEffects> =>
  request<ChangeEffects>(`/projects/${projectId}/work/preview`, put('POST', change))

/** Saves the whole list of who does what, and gives the work as it is now. */
export const saveWork = (projectId: string, change: WorkChange): Promise<HeadWork> => request<HeadWork>(`/projects/${projectId}/work`, put('PUT', change))
