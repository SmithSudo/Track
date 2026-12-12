interface MaterialSymbolProps {
  name: string;
  className?: string;
  filled?: boolean;
}

export function MaterialSymbol({
  name,
  className = "",
  filled = false,
}: MaterialSymbolProps) {
  return (
    <span
      aria-hidden="true"
      className={`material-symbols-outlined ${className}`}
      style={
        filled
          ? { fontVariationSettings: "'FILL' 1, 'wght' 400, 'GRAD' 0, 'opsz' 20" }
          : undefined
      }
    >
      {name}
    </span>
  );
}
