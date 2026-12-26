export const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600'
export const FIELD =
  `w-full text-sm text-slate-700 bg-white border border-slate-200 rounded-lg px-3 py-2.5 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-300 ${FOCUS}`
export const LABEL = 'block text-xs font-semibold text-slate-600 mb-1.5'
export const BADGE = 'inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-2xs font-semibold ring-1 ring-inset'
export const CARD = 'bg-white border border-slate-200 rounded-xl'
export const ICON_BUTTON =
  `p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${FOCUS}`
/** One tab in a row of tabs: the open one is underlined in blue. */
export const tabClass = (isOpen: boolean): string =>
  `flex-1 px-2 py-2.5 text-xs font-semibold border-b-2 transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600 ${
    isOpen ? 'border-blue-600 text-blue-700' : 'border-transparent text-slate-500 hover:text-slate-700'
  }`
