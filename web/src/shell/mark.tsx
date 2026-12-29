/** The lighthouse, on a grid of ten squares. Its lamp is lit. */
export function Mark({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 10 10" aria-hidden="true" style={{ flex: "none" }}>
      <path fill="var(--k-text)" d="M4 0h2v1H4zM3 1h4v1H3zM1 4h8v1H1zM3 5h4v5H3z" />
      <path fill="var(--k-blue)" d="M3 2h4v2H3z" />
    </svg>
  );
}
