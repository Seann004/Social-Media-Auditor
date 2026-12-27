import { messageOf, uploadVersion } from './api'

/** Keeps the PDF a checklist was made from as the guideline's first version. Says what to tell the user when it cannot. */
export async function keepOriginal(guidelineId: string, file: File): Promise<string | null> {
  try {
    await uploadVersion(guidelineId, { file, label: '', placement: 'newest', madeChecklist: true })
    return null
  } catch (err) {
    console.error('The original PDF was not kept:', err)
    return `The checklist is saved, but its PDF was not kept as a version: ${messageOf(err)} You can upload it under Versions.`
  }
}
