import { Link } from 'react-router-dom'

/** How the PDF is uploaded without a website: an address to go to, or what opens the form for a guideline that does not exist yet. */
export type UploadWay = string | (() => void)

interface UploadInsteadProps {
  way: UploadWay
  /** The link leads to another page or dialog. */
  onLeave: () => void
  className: string
  children: string
}

export default function UploadInstead({ way, onLeave, className, children }: UploadInsteadProps) {
  return typeof way === 'string'
    ? <Link to={way} onClick={onLeave} className={className}>{children}</Link>
    : <button type="button" onClick={way} className={className}>{children}</button>
}
