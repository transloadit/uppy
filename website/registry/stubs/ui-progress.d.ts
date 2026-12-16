import type { ComponentProps } from 'react'

export interface ProgressProps extends Omit<ComponentProps<'div'>, 'children'> {
  value: number | null
}

export declare function Progress(props: ProgressProps): React.JSX.Element
