/** Sending questions back to auditors, and telling an auditor the final answer of a question they flagged. */
import type { Router } from 'express'
import { supabase } from '../../config/supabase.js'
import { fetchUserNames } from '../../services/dbService.js'
import { workRepository } from '../assignments/supabaseRepository.js'
import { appUrlOf } from '../notifications/appUrl.js'
import { createBrevoMailer } from '../notifications/email.js'
import { createNotifier } from '../notifications/notifier.js'
import { createSupabaseNotificationRepository } from '../notifications/supabaseRepository.js'
import { createFlagAnswered, type TellFlaggers } from './flagAnswered.js'
import { sentBackNotice } from './notices.js'
import { createSendBackRouter } from './routes.js'
import { createSendBack } from './sendBack.js'
import { projectGate, sendBackRepository } from './supabaseRepository.js'

export interface SendBackModule {
  router: Router
  /** The auditor submitted again. Never throws: the submit stands whatever happens here. */
  answered(projectId: string, userId: string): Promise<void>
  tellFlaggers: TellFlaggers
}

async function flaggersOf(projectId: string, itemId: string): Promise<string[]> {
  const { data, error } = await supabase.from('Audit_Result').select('userId').eq('projectId', projectId).eq('itemId', itemId).eq('result', 'needs_review')
  if (error) throw new Error(error.message)
  return [...new Set(((data ?? []) as { userId: string }[]).map((r) => r.userId))]
}

async function titleOf(projectId: string): Promise<string> {
  return (await projectGate.info(projectId))?.title ?? 'an audit'
}

export function createSendBackModule(env: Record<string, string | undefined>): SendBackModule {
  const people = createSupabaseNotificationRepository(supabase)
  const notifier = createNotifier({ repo: people, mailer: createBrevoMailer(env), appUrl: appUrlOf(env) })
  const sendBack = createSendBack({
    rows: sendBackRepository,
    work: workRepository,
    project: projectGate,
    names: fetchUserNames,
    tell: async (projectId, userId, title, count, sentAt) => {
      const found = await people.listPeople([userId])
      if (found.length === 0) throw new Error('the auditor was not found')
      await notifier.notify(found, sentBackNotice({ projectId, userId, title, count, sentAt }))
    },
  })

  return {
    router: createSendBackRouter(sendBack, projectGate),
    async answered(projectId, userId) {
      try {
        await sendBack.answered(projectId, userId)
      } catch (err) {
        console.error('[send-back] Send-backs were not marked answered after a submit:', { projectId, userId, error: err instanceof Error ? err.message : 'unknown' })
      }
    },
    tellFlaggers: createFlagAnswered({ flaggersOf, titleOf, people, notifier }),
  }
}
