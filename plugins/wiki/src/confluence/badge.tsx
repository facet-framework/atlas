export function ConfluenceMark() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      {/* eslint-disable facet/no-inline-color -- Atlassian's Confluence mark in its brand colours, as the release gates allow. */}
      <defs>
        <linearGradient id="atlas-cfg1" x1="99%" x2="34%" y1="18%" y2="86%">
          <stop offset="18%" stopColor="#0052CC" />
          <stop offset="100%" stopColor="#2684FF" />
        </linearGradient>
        <linearGradient id="atlas-cfg2" x1="1%" x2="66%" y1="82%" y2="14%">
          <stop offset="18%" stopColor="#0052CC" />
          <stop offset="100%" stopColor="#2684FF" />
        </linearGradient>
      </defs>
      {/* eslint-enable facet/no-inline-color */}
      <path
        fill="url(#atlas-cfg1)"
        d="M.87 18.26c-.25.4-.53.87-.76 1.24a.76.76 0 0 0 .26 1.04l4.96 3.05a.77.77 0 0 0 1.06-.26c.2-.33.45-.75.72-1.2 1.9-3.14 3.82-2.75 7.28-1.1l4.92 2.34a.77.77 0 0 0 1.03-.38l2.36-5.34a.76.76 0 0 0-.38-1c-1.04-.5-3.1-1.46-4.96-2.36C10.6 11.02 4.96 11.24.87 18.26z"
      />
      <path
        fill="url(#atlas-cfg2)"
        d="M23.13 5.74c.25-.4.53-.87.76-1.24a.76.76 0 0 0-.26-1.04L18.67.41a.77.77 0 0 0-1.06.26c-.2.33-.45.75-.72 1.2-1.9 3.14-3.82 2.75-7.28 1.1L4.7.64a.77.77 0 0 0-1.03.38L1.3 6.36a.76.76 0 0 0 .38 1c1.04.5 3.1 1.46 4.96 2.36 6.76 3.27 12.4 3.05 16.49-3.98z"
      />
    </svg>
  );
}
