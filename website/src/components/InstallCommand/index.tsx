import type { ReactNode } from 'react'

import { useCopyToClipboard } from '../../hooks/useCopyToClipboard'
import { trackPlausibleEvent } from '../../utils/plausible'
import CopyStateIcon from '../CopyStateIcon'
import styles from './styles.module.css'

type Props = {
  command: string
  className?: string
  trackingProps?: { target?: string; packageManager?: string }
}

export default function InstallCommand({
  command,
  className,
  trackingProps,
}: Props): ReactNode {
  const { copied, copy } = useCopyToClipboard(command, () =>
    trackPlausibleEvent('Install Copy', { type: 'command', ...trackingProps }),
  )

  return (
    <div className={[styles.wrapper, className].filter(Boolean).join(' ')}>
      <code className={styles.command}>
        <span className={styles.prompt} aria-hidden>
          $
        </span>
        {command}
      </code>
      <button
        type="button"
        className={styles.copy}
        onClick={copy}
        aria-label={copied ? 'Copied' : `Copy "${command}" to clipboard`}
      >
        <CopyStateIcon copied={copied} />
      </button>
    </div>
  )
}
