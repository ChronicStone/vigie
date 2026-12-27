import css from "./working.module.css";

/** Three squares passing the light along. The only spinner in the kit. */
export function Working() {
  return (
    <svg className={css.squares} width="14" height="14" viewBox="0 0 14 14" fill="currentColor" role="img" aria-label="Working">
      <path d="M0 5h4v4H0z" />
      <path d="M5 5h4v4H5z" />
      <path d="M10 5h4v4h-4z" />
    </svg>
  );
}
