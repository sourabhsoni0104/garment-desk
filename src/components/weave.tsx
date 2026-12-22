/** A close-up of 3/1 twill: each indigo warp thread passes over three weft threads, then under one, stepping sideways every row. */
export function Weave({ className = "" }: { className?: string }) {
  const T = 19; // one thread
  const n = 4;
  return (
    <svg className={className} aria-hidden="true" preserveAspectRatio="xMidYMid slice" width="100%" height="100%">
      <defs>
        <linearGradient id="warp" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="#121746" />
          <stop offset="0.3" stopColor="#3645a8" />
          <stop offset="0.55" stopColor="#2a3690" />
          <stop offset="1" stopColor="#0f133b" />
        </linearGradient>
        <linearGradient id="weft" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#8d94bd" />
          <stop offset="0.4" stopColor="#dfe2f0" />
          <stop offset="1" stopColor="#6f769f" />
        </linearGradient>
        <pattern id="twill" width={T * n} height={T * n} patternUnits="userSpaceOnUse">
          <rect width={T * n} height={T * n} fill="#0a0d2b" />
          {Array.from({ length: n }, (_, r) => <rect key={r} x={0} y={r * T + 2} width={T * n} height={T - 4} fill="url(#weft)" />)}
          {Array.from({ length: n }, (_, c) =>
            // The float is drawn twice so it wraps cleanly round the tile.
            [0, -n].map((up) => <rect key={`${c}${up}`} x={c * T + 0.75} y={(c + up) * T + T * 0.82} width={T - 1.5} height={T * 3.36} rx={T * 0.42} fill="url(#warp)" />),
          )}
        </pattern>
        <linearGradient id="fall" x1="0" x2="1" y1="0" y2="1">
          <stop offset="0" stopColor="#0c1036" stopOpacity="0" />
          <stop offset="1" stopColor="#0c1036" stopOpacity="0.72" />
        </linearGradient>
      </defs>
      <rect width="100%" height="100%" fill="url(#twill)" />
      <rect width="100%" height="100%" fill="url(#fall)" />
    </svg>
  );
}
