export type Platform =
  | 'TikTok'
  | 'Instagram'
  | 'Facebook'
  | 'Snapchat'
  | 'YouTube'
  | 'Discord'
  | 'X (Twitter)'
  | (string & {})

export type AuditStatus = 'draft' | 'in_progress' | 'completed' | 'under_review'

export type ChecklistItemStatus =
  | 'not_started'
  | 'compliant'
  | 'non_compliant'
  | 'partially'
  | 'not_applicable'
  | 'needs_review'

export type UserRole = 'head_auditor' | 'auditor' | 'admin'

export type SubmissionStatus = 'not_submitted' | 'pending_review' | 'approved' | 'rejected'

export type Severity = 'critical' | 'major' | 'minor'

export interface User {
  id: string
  name: string
  role: UserRole
  initials: string
  color: string
}

export interface Guideline {
  id: string
  name: string
  shortName: string
  version: string
  description: string
  source: string
  categories: string[]
  itemCount: number
  lastUpdated: string
  isDeleted?: boolean
  projectId?: string | null
  originalGuidelineId?: string | null
}

export interface ChecklistItem {
  id: string
  guidelineId: string
  category: string
  text: string
  severity: Severity
  reference?: string
  feature?: string
  itemName?: string
  itemCode?: string
  rowType?: string
  helpText?: string
  verbatimClauseText?: string
  answerOptions?: string
  evidenceSource?: string
}

export interface AuditFindings {
  findings?: string
}

export interface AuditProject {
  id: string
  name: string
  platform: Platform
  guidelineIds: string[]
  status: AuditStatus
  submissionStatus: SubmissionStatus
  submissionRemarks?: string
  headAuditorId: string
  auditorIds: string[]
  createdAt: string
  updatedAt: string
  dueDate?: string
  scope: string[]
  notes?: string
}

export interface AuditResponse {
  id: string
  projectId: string
  checklistItemId: string
  status: ChecklistItemStatus
  notes?: string
  findings?: string
  auditorId: string
  updatedAt: string
  disputedRating?: number
  /** An audit filled it in, and nobody has kept or changed it yet. It is held in the head auditor's name. */
  filledByAi?: boolean
  /** In a divided project, an answer that does not count: the item is not that person's, or the AI filled it in. */
  notCounted?: boolean
}

export interface ProjectScore {
  total: number
  compliant: number
  nonCompliant: number
  notApplicable: number
  answered: number
  disputed: number
  applicable: number
  percentage: number
  progress: number
}