import { request } from '../../lib/db'
import type { AuditorResults } from './types'

export const fetchAuditorResults = (projectId: string): Promise<AuditorResults> => request<AuditorResults>(`/projects/${projectId}/auditor-results`)
