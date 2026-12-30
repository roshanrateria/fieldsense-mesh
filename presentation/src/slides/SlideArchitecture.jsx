import SlideChrome from '../components/SlideChrome.jsx';

const ORIGINS = [
  {
    role: 'Hub',
    host: 'fieldsense-mesh-hub.pages.dev',
    action: 'Local vision · diagnose_leaf',
    tag: 'EDGE HOST',
    y: 77,
    path: 'M 640 290 C 762 290 822 77 974 77',
    accent: 'forest',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 2 2.8 6.7 12 11.4l9.2-4.7L12 2Z" />
        <path d="m2.8 12 9.2 4.7 9.2-4.7" />
        <path d="m2.8 17.3 9.2 4.7 9.2-4.7" />
      </svg>
    ),
  },
  {
    role: 'Agronomy',
    host: 'fieldsense-mesh-agronomy.pages.dev',
    action: 'calculate_dosage · 7.5L organic',
    tag: 'PEER 01',
    y: 219,
    path: 'M 640 290 C 762 290 822 219 974 219',
    accent: 'forest',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 19c4.5-.5 8.2-2.8 10.6-6.8 1.9-3.2 2.6-6.3 2.4-9.2-3 .8-5.6 2.2-7.8 4.5C6.3 10.4 4.7 14.4 4 19Z" />
        <path d="M4 19c2.8-3.8 5.9-6.6 9.8-8.7" />
        <path d="M17 16c1.4.7 2.4 1.8 3 3.3" />
      </svg>
    ),
  },
  {
    role: 'Co-op',
    host: 'fieldsense-mesh-coop.pages.dev',
    action: 'check_stock · 3 packs · ₹1440.00',
    tag: 'PEER 02',
    y: 361,
    path: 'M 640 290 C 762 290 822 361 974 361',
    accent: 'amber',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5v-9Z" />
        <path d="m3 7.5 9 4.5 9-4.5" />
        <path d="M12 12v9" />
        <path d="M7.5 5.2 16.5 10" />
      </svg>
    ),
  },
  {
    role: 'Outbreak',
    host: 'fieldsense-mesh-outbreak.pages.dev',
    action: 'check_advisories · Grid AA-12',
    tag: 'PEER 03',
    y: 503,
    path: 'M 640 290 C 762 290 822 503 974 503',
    accent: 'crimson',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 3.2 21 19.5H3L12 3.2Z" />
        <path d="M12 9.5v4.6" />
        <circle cx="12" cy="16.7" r=".8" fill="currentColor" stroke="none" />
      </svg>
    ),
  },
];

export default function SlideArchitecture() {
  return (
    <SlideChrome number={1} chapter="ARCHITECTURE" footer="FARMER BROWSER → 4 LIVE HTTPS ORIGINS · ZERO IMAGE UPLOAD">
      <section className="s1-hero">
        <div className="s1-hero-copy">
          <p className="eyebrow rise-in" style={{ '--delay': '0.08s' }}>
            <span className="eyebrow-dot" /> LOCAL-FIRST AGENT MESH · LIVE ON CLOUDFLARE PAGES
          </p>
          <h1 className="rise-in" style={{ '--delay': '0.16s' }}>
            Local ML at the edge.
            <span>Four live origins in one mesh.</span>
          </h1>
        </div>

        <div className="zero-bill stamp-in" style={{ '--delay': '0.3s' }}>
          <span className="bill-kicker">INFRASTRUCTURE COST</span>
          <strong>$0 Backend / $0 Cloud GPU</strong>
          <span className="bill-foot">Static origins · no inference server · no paid model API</span>
        </div>
      </section>

      <section className="diagram-card rise-in" style={{ '--delay': '0.38s' }} aria-label="FieldSense Mesh architecture diagram">
        <div className="arch-canvas">
          <svg className="hop-layer" viewBox="0 0 1692 580" aria-hidden="true">
            <defs>
              <filter id="packetGlow" x="-80%" y="-80%" width="260%" height="260%">
                <feGaussianBlur stdDeviation="4" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>
            {ORIGINS.map((origin, index) => (
              <g key={origin.role}>
                <path id={`hop-base-${index}`} className="hop-base" d={origin.path} />
                <path
                  className={`hop-flow hop-flow-${origin.accent}`}
                  d={origin.path}
                  style={{ animationDelay: `${index * -0.22}s` }}
                />
              </g>
            ))}
            <circle className="source-pulse" cx="640" cy="290" r="12" />
            <circle className="source-core" cx="640" cy="290" r="6" />
          </svg>

          <div className="packet-layer" aria-hidden="true">
            {ORIGINS.map((origin, index) => (
              <span
                key={origin.role}
                className={`packet packet-${origin.accent}`}
                style={{
                  offsetPath: `path("${origin.path}")`,
                  animationDelay: `${index * -0.68}s`,
                }}
              />
            ))}
            {ORIGINS.map((origin, index) => (
              <span
                key={`echo-${origin.role}`}
                className={`packet packet-echo packet-${origin.accent}`}
                style={{
                  offsetPath: `path("${origin.path}")`,
                  animationDelay: `${index * -0.68 - 0.22}s`,
                }}
              />
            ))}
          </div>

          <article className="browser-panel">
            <div className="browser-bar">
              <div className="browser-dots" aria-hidden="true">
                <i />
                <i />
                <i />
              </div>
              <div className="browser-url">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                  <rect x="5" y="10.5" width="14" height="10" rx="2" />
                  <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
                </svg>
                farmer-browser.local
              </div>
              <span className="browser-live"><i /> LOCAL</span>
            </div>

            <div className="browser-body">
              <div className="browser-kicker">
                <span>FARMER BROWSER</span>
                <span className="mono-chip">EDGE RUNTIME</span>
              </div>

              <div className="model-visual">
                <div className="leaf-scanner" aria-hidden="true">
                  <div className="scanner-ring scanner-ring-a" />
                  <div className="scanner-ring scanner-ring-b" />
                  <svg viewBox="0 0 120 120" fill="none">
                    <path
                      className="leaf-vein"
                      d="M26 92c17-2 30-9 40-22 8-11 11-22 10-36-12 2-23 7-32 16-11 11-16 25-18 42Z"
                    />
                    <path className="leaf-vein leaf-vein-thin" d="M27 91c18-15 28-29 42-47" />
                    <path className="leaf-vein leaf-vein-thin" d="M43 73c7 0 13-2 19-6" />
                    <path className="leaf-vein leaf-vein-thin" d="M53 59c8-1 13-4 17-8" />
                    <path className="leaf-vein leaf-vein-thin" d="M61 47c2-5 5-8 10-11" />
                    <circle className="leaf-spot" cx="56" cy="47" r="3.1" />
                    <circle className="leaf-spot leaf-spot-b" cx="69" cy="60" r="2.2" />
                  </svg>
                  <span className="scan-line" />
                  <span className="scan-bracket scan-bracket-tl" />
                  <span className="scan-bracket scan-bracket-br" />
                </div>

                <div className="model-copy">
                  <span className="micro-label">LOCAL VISION MODEL</span>
                  <h2>8.8 MB MobileNetV2 ONNX</h2>
                  <p>ONNX Runtime Web · single-thread WASM</p>
                  <div className="leaf-callout">
                    <span className="callout-dot" />
                    Apple leaf · Cedar Apple Rust
                  </div>
                </div>
              </div>

              <div className="metric-row">
                <div className="metric-tile metric-latency">
                  <span className="metric-label">WARM INFERENCE</span>
                  <strong>~22 ms warm</strong>
                  <span className="metric-foot">browser-local · no network hop</span>
                </div>
                <div className="metric-tile metric-privacy">
                  <span className="metric-label">PRIVACY BOUNDARY</span>
                  <strong>0 Image Bytes Uploaded</strong>
                  <span className="metric-foot">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
                      <path d="m8.6 12 2.2 2.2 4.5-4.7" />
                    </svg>
                    pixels stay on the device
                  </span>
                </div>
              </div>

              <div className="register-strip">
                <span className="register-label">OAW ACTION</span>
                <code>window.oawActions.diagnose_leaf = action;</code>
                <span className="register-effect">read</span>
              </div>
            </div>
          </article>

          {ORIGINS.map((origin, index) => (
            <article
              key={origin.role}
              className={`origin-card origin-${origin.accent}`}
              style={{ top: `${origin.y - 61}px`, '--card-delay': `${0.75 + index * 0.15}s` }}
            >
              <div className="origin-icon">{origin.icon}</div>
              <div className="origin-copy">
                <div className="origin-head">
                  <span className="origin-role">{origin.role}</span>
                  <span className="origin-tag">{origin.tag}</span>
                </div>
                <div className="origin-host">{origin.host}</div>
                <div className="origin-action">{origin.action}</div>
              </div>
              <div className="origin-status">
                <span className="https-chip">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
                    <rect x="5" y="10.5" width="14" height="10" rx="2" />
                    <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
                  </svg>
                  HTTPS
                </span>
                <span className="live-chip"><i /> LIVE</span>
              </div>
              <span className="origin-port" style={{ top: '61px' }} aria-hidden="true" />
              <span className="origin-arrival" style={{ '--arrival-delay': `${index * -0.22}s` }} aria-hidden="true" />
            </article>
          ))}
        </div>

        <div className="diagram-caption">
          <span><i className="legend-dot legend-forest" /> Local inference stays in the browser</span>
          <span><i className="legend-line" /> Consent-gated action hops</span>
          <span><i className="legend-dot legend-amber" /> Direct peer calls over HTTPS</span>
          <span><i className="legend-dot legend-crimson" /> Writes require owning-origin confirmation</span>
        </div>
      </section>
    </SlideChrome>
  );
}
