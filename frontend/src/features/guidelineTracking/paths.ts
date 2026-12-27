export const versionsPath = (guidelineId: string): string => `/guidelines/${encodeURIComponent(guidelineId)}/versions`

export const comparePath = (guidelineId: string, from: string, to: string): string =>
  `/guidelines/${encodeURIComponent(guidelineId)}/compare?${new URLSearchParams({ from, to })}`

export const checklistPath = (guidelineId: string): string => `/guidelines/${encodeURIComponent(guidelineId)}/checklist`

export const updatesPath = (guidelineId: string): string => `/guidelines/${encodeURIComponent(guidelineId)}/updates`

export const WEBSITES_PATH = '/guidelines/websites'
