const sizes = {
  sm: 'size-9 text-sm',
  md: 'size-12 text-lg',
  lg: 'size-44 text-6xl',
}

interface AvatarProps {
  name: string
  src: string | undefined
  size: keyof typeof sizes
  /** Set when the name is written right next to the avatar. */
  decorative?: boolean
}

export function Avatar({ name, src, size, decorative = false }: AvatarProps) {
  if (src) {
    return (
      <img
        src={src}
        alt={decorative ? '' : `${name}’s profile photo`}
        className={`${sizes[size]} shrink-0 rounded-full object-cover`}
      />
    )
  }

  const initials = name
    .split(' ')
    .map((part) => part[0])
    .join('')
    .slice(0, 2)

  return (
    <span
      className={`${sizes[size]} display grid shrink-0 place-items-center rounded-full bg-enamel font-bold text-panel`}
    >
      <span aria-hidden="true">{initials}</span>
      {!decorative && <span className="sr-only">{name}, no photo yet</span>}
    </span>
  )
}
