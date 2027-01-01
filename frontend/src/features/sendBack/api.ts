import { request } from '../../lib/db'
import type { SendBackRequest, SendBackRow } from './types'

export const fetchSendBacks = async (projectId: string): Promise<SendBackRow[]> =>
  (await request<{ sendBacks: SendBackRow[] }>(`/projects/${projectId}/send-backs`)).sendBacks

export async function sendQuestionsBack(projectId: string, items: readonly SendBackRequest[]): Promise<{ sentTo: string[]; count: number }> {
  const { sentTo, count } = await request<{ success: true; sentTo: string[]; count: number }>(`/projects/${projectId}/send-back`, { method: 'POST', body: JSON.stringify({ items }) })
  return { sentTo, count }
}
