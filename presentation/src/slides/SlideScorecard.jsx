import SlideChrome from '../components/SlideChrome.jsx';

const Check = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m5 12.5 4.4 4.3L19 6.6" />
  </svg>
);

const BRIDGES = [
  { name: 'Agronomy Peer', action: 'calculate_dosage' },
  { name: 'Co-op Peer', action: 'check_stock' },
  { name: 'Outbreak Peer', action: 'check_advisories' },
];

const PEER_HOSTS = [
  'fieldsense-mesh-agronomy.pages.dev',
  'fieldsense-mesh-coop.pages.dev',
  'fieldsense-mesh-outbreak.pages.dev',
];

export default function SlideScorecard() {
  return (
    <SlideChrome number={3} chapter="SCORECARD" footer="LIVE VERIFICATION · 1920×1080 PLAYWRIGHT E2E · PRODUCTION CLOUDFLARE PAGES">
      <section className="s3-hero">
        <div>
          <p className="eyebrow rise-in" style={{ '--delay': '0.08s' }}>
            <span className="eyebrow-dot" /> DEPLOYED MESH SCORECARD · LIVE ON CLOUDFLARE PAGES
          </p>
          <h1 className="rise-in" style={{ '--delay': '0.16s' }}>
            Every claim verified.
            <span>Zero image bytes uploaded.</span>
          </h1>
        </div>
        <div className="s3-seal stamp-in" style={{ '--delay': '0.34s' }} aria-label="22 of 22 OAW conformance checks passed">
          <div className="s3-seal-inner">
            <strong>22/22</strong>
            <span>CONFORMANCE<br />PASS</span>
          </div>
        </div>
      </section>

      <section className="s3-score-grid" aria-label="FieldSense Mesh verification scorecard">
        <article
          className="s3-card s3-card-origins"
          style={{ '--delay': '0.46s' }}
          aria-label="4/4 HTTPS Origins: 22/22 OAW Conformance PASS"
        >
          <div className="s3-primary-half">
            <span className="s3-card-label">HTTPS ORIGINS</span>
            <div className="s3-big-number">4/4 <span>HTTPS Origins</span></div>
            <p className="s3-primary-copy">
              Hub plus three live peer sites, each served over TLS from Cloudflare Pages with no server process.
            </p>
          </div>
          <div className="s3-primary-half">
            <span className="s3-card-label">OAW CONFORMANCE</span>
            <div className="s3-conformance-row">
              <div className="s3-ring" aria-hidden="true">
                <div className="s3-ring-center">
                  <strong>22/22</strong>
                  <span>CHECKS</span>
                </div>
              </div>
              <div className="s3-conformance-copy">
                <strong>OAW Conformance PASS</strong>
                <span>22 of 22 checks clear on the deployed 4-origin mesh.</span>
                <div className="s3-mini-checks">
                  <span><Check /> 4/4 origins</span>
                  <span><Check /> 3/3 bridges</span>
                  <span><Check /> 0 runtime edits</span>
                  <span><Check /> 0 B uploads</span>
                </div>
              </div>
            </div>
          </div>
        </article>

        <article className="s3-card s3-bridges" style={{ '--delay': '0.62s' }} aria-label="3/3 Verified Cross-Origin Bridges">
          <span className="s3-card-label">CROSS-ORIGIN BRIDGES</span>
          <div className="s3-big-number">3/3 <span>Verified</span></div>
          <p className="s3-primary-copy">Real MessageChannel hops across all three peer origins.</p>
          <div className="s3-bridge-list">
            {BRIDGES.map((bridge, index) => (
              <div
                key={bridge.name}
                className="s3-bridge-item"
                style={{ '--item-delay': `${0.94 + index * 0.1}s` }}
              >
                <i><Check /></i>
                {bridge.name}
                <em>{bridge.action}</em>
              </div>
            ))}
          </div>
        </article>

        <article className="s3-card s3-card-runtime" style={{ '--delay': '0.76s' }} aria-label="Untouched Official Runtime">
          <div className="s3-card-top">
            <span className="s3-mini-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 2.5 20 6v6c0 4.6-3.2 8-8 9.5C7.2 20 4 16.6 4 12V6l8-3.5Z" />
                <path d="M9 12.2 11 14l4-4.4" />
              </svg>
            </span>
            <span className="s3-check-pill"><Check /> 0 RUNTIME EDITS</span>
          </div>
          <div>
            <h2>Untouched Official Runtime</h2>
            <p>OAW runtime ships as-is: zero forks, zero patches, and no private inference server behind the mesh.</p>
          </div>
        </article>

        <article className="s3-card s3-card-privacy" style={{ '--delay': '0.9s' }} aria-label="0 Image Bytes Uploaded">
          <div className="s3-card-top">
            <span className="s3-mini-icon amber" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                <rect x="4.5" y="10" width="15" height="10.5" rx="2.4" />
                <path d="M8 10V7.4a4 4 0 0 1 8 0V10" />
                <circle cx="12" cy="15.2" r="1.2" fill="currentColor" stroke="none" />
              </svg>
            </span>
            <span className="s3-check-pill"><Check /> PRIVACY BOUNDARY</span>
          </div>
          <div>
            <div className="s3-big-number">0 B <span>Image Bytes Uploaded</span></div>
            <p>Leaf pixels stay inside the farmer&apos;s browser. Only consent-gated JSON action calls leave the page.</p>
          </div>
        </article>

        <article className="s3-card s3-card-live" style={{ '--delay': '1.02s' }} aria-label="4 of 4 static origins live on Cloudflare Pages">
          <div className="s3-card-top">
            <span className="s3-card-label">CLOUDFLARE PAGES</span>
            <span className="s3-check-pill"><Check /> LIVE</span>
          </div>
          <div>
            <h2>4/4 static origins live.</h2>
            <div className="s3-live-pills">
              {['hub', 'agronomy', 'co-op', 'outbreak'].map((name) => (
                <span key={name}><i /> {name}</span>
              ))}
            </div>
            <p style={{ marginTop: '9px' }}>No cold starts. No servers to scale. HTTPS on every hop.</p>
          </div>
        </article>
      </section>

      <section className="s3-url-strip" style={{ '--delay': '1.16s' }} aria-label="Live mesh entrypoint">
        <div className="s3-url-copy">
          <div className="s3-url-kicker"><i /> LIVE MESH ENTRYPOINT</div>
          <div className="s3-url">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="9.2" />
              <path d="M3.4 12h17.2M12 2.8c2.5 2.5 3.9 5.8 3.9 9.2s-1.4 6.7-3.9 9.2c-2.5-2.5-3.9-5.8-3.9-9.2S9.5 5.3 12 2.8Z" />
            </svg>
            https://fieldsense-mesh-hub.pages.dev
          </div>
          <div className="s3-url-sub">
            Open the live demo in any modern browser. The deterministic 4-origin walkthrough needs no install and no API key.
          </div>
        </div>
        <div className="s3-peer-stack">
          <div className="s3-peer-label">VERIFIED PEER ORIGINS</div>
          {PEER_HOSTS.map((host) => (
            <div key={host} className="s3-peer">
              <i />
              <span>{host}</span>
              <em>HTTPS</em>
            </div>
          ))}
        </div>
      </section>
    </SlideChrome>
  );
}
