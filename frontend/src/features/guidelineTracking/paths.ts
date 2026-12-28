export const versionsPath = (guidelineId: string): string => `/guidelines/${encodeURIComponent(guidelineId)}/versions`

/** In the address of the Versions page: opens the upload. */
export const UPLOAD_PARAM = 'upload'
export const uploadPath = (guidelineId: string): string => `${versionsPath(guidelineId)}?${UPLOAD_PARAM}=1`

/** `change` (see textKey) opens the comparison at that change, or else at the page. */
export const comparePath = (guidelineId: string, from: string, to: string, at?: { change: string; page: number | null }): string =>
  `/guidelines/${encodeURIComponent(guidelineId)}/compare?${new URLSearchParams({ from, to, ...(at ? { change: at.change } : {}), ...(at?.page ? { page: String(at.page) } : {}) })}`

export const checklistPath = (guidelineId: string): string => `/guidelines/${encodeURIComponent(guidelineId)}/checklist`

export const WEBSITES_PATH = '/guidelines/websites'
