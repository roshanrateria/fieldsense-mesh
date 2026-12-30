export default function SlideChrome({ number, chapter, footer, children }) {
  return (
    <main className={`slide slide-${number}`}>
      <div className="slide-atmosphere" aria-hidden="true">
        <div className="atmo-glow atmo-glow-a" />
        <div className="atmo-glow atmo-glow-b" />
        <div className="atmo-grid" />
      </div>

      <header className="slide-top">
        <div className="brand-lockup">
          <span className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 40 40" fill="none">
              <path d="M20 4.5 34 12v16L20 35.5 6 28V12L20 4.5Z" stroke="currentColor" strokeWidth="2.2" />
              <path d="M13 23.5c4.4-.6 8.1-3 10.2-7.3 1.7 5.6-1.2 10.8-6.9 12.4" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
              <path d="M13 23.5c2.6-3 5.4-5 8.8-6.6" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
              <circle cx="20" cy="20" r="16.2" stroke="currentColor" strokeWidth="1.2" strokeDasharray="2.5 4" opacity=".5" />
            </svg>
          </span>
          <div>
            <div className="brand-name">FieldSense <span>Mesh</span></div>
            <div className="brand-sub">LOCAL-FIRST AGRICULTURE AGENT MESH</div>
          </div>
        </div>

        <div className="slide-top-right">
          <span className="chapter-chip">{chapter}</span>
          <span className="slide-count"><strong>0{number}</strong> / 03</span>
        </div>
      </header>

      {children}

      <footer className="slide-foot">
        <span className="foot-mono">{footer}</span>
        <span className="foot-dots" aria-hidden="true">
          {[1, 2, 3].map((dot) => (
            <i key={dot} className={dot === number ? 'is-active' : ''} />
          ))}
        </span>
        <span className="foot-right">FieldSense Mesh <span>·</span> Zero-cloud farm intelligence</span>
      </footer>
    </main>
  );
}
