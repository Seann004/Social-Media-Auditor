/** Tells people about what needs them: under the website's bell, and by email where that is set up. No login name or password is ever in a notice. */
import type { Notifier } from '../notifications/notifier.js'
import type { NotificationRepository } from '../notifications/repository.js'
import type { AppRepository } from './appRepository.js'
import type { TestAccount } from './appTypes.js'
import type { AuditData } from './auditData.js'

export interface EvidenceNotices {
  /** The account can't be used until a person signs it in: one notice for each `at`, to the head auditor of the project holding it. Never throws. */
  tellReconnect(account: TestAccount, why: string, at: string): Promise<void>
}

export interface EvidenceNoticesDeps {
  notifier: Pick<Notifier, 'notify'>
  people: Pick<NotificationRepository, 'listPeople'>
  audit: Pick<AuditData, 'getProjectInfo'>
  appRepo: Pick<AppRepository, 'getAppSource'>
}

export function createEvidenceNotices({ notifier, people, audit, appRepo }: EvidenceNoticesDeps): EvidenceNotices {
  async function appNameOf(projectId: string): Promise<string> {
    const app = await appRepo.getAppSource(projectId)
    return app === null ? 'the app' : new URL(app.appUrl).host
  }

  return {
    async tellReconnect(account, why, at) {
      try {
        const project = await audit.getProjectInfo(account.projectId)
        const [head] = project?.headAuditorId ? await people.listPeople([project.headAuditorId]) : []
        if (head === undefined) throw new Error('the project has no head auditor')
        await notifier.notify([head], {
          guidelineId: null,
          kind: 'account_reconnect',
          title: `${account.label} needs reconnecting`,
          body: `SafetyAudit can't sign this test account in to ${await appNameOf(account.projectId)} by itself. ${why} Open the project and press Reconnect beside the account.`,
          link: `/projects/${account.projectId}`,
          eventKey: `account_reconnect:${account.id}:${at}`,
        })
      } catch (err) {
        console.error('[evidence] Nobody was told that a test account needs reconnecting:', { accountId: account.id, error: err instanceof Error ? err.message : 'unknown' })
      }
    },
  }
}
