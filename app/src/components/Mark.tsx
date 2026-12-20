/** The app's own mark: a file sheet with a turned corner and one redacted line. Drawn for this app. */
export function Mark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M5 3.5h9.5L19 8v12.5H5z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M14.5 3.5V8H19" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M8 11h5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <rect x="8" y="13.25" width="8" height="2.5" rx="0.4" fill="currentColor" />
      <path d="M8 18h6.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}
