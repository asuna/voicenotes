const AVATAR_TONES = ['ds-spk-0', 'ds-spk-1', 'ds-spk-2', 'ds-spk-3'];

/** Overlapping speaker avatars; initials with tooltips. */
export function AvatarStack({ names, max = 4 }: { names: string[]; max?: number }) {
  const shown = names.slice(0, max);
  const rest = names.length - shown.length;
  if (shown.length === 0) return <span className="text-fg-muted text-xs">—</span>;
  return (
    <div className="flex -space-x-1.5" aria-hidden="true">
      {shown.map((name, i) => (
        <span
          key={`${name}-${i}`}
          title={name}
          className={`ds-spk ${AVATAR_TONES[i % 4]} h-6 w-6 rounded-full p-0 !text-[0.62rem] ring-2 ring-surface`}
        >
          {name.slice(0, 1)}
        </span>
      ))}
      {rest > 0 ? (
        <span className="ds-spk h-6 w-6 rounded-full p-0 !text-[0.62rem] ring-2 ring-surface bg-surface-muted text-fg-muted">
          +{rest}
        </span>
      ) : null}
    </div>
  );
}

/** Inline speaker chip used in todo owners. */
export function SpeakerChip({ name }: { name: string }) {
  return <span className="ds-spk ds-spk-0">{name}</span>;
}
