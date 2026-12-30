import SlideChrome from '../components/SlideChrome.jsx';

const span = (className, text) => <span className={className}>{text}</span>;

const CODE_LINES = [
  <>
    {span('tok-kw', 'import')} {span('tok-punc', '{ ')}{span('tok-id', 'createLocalMlAction')}{span('tok-punc', ' }')} {span('tok-kw', 'from')} {span('tok-str', "'@oaw/local-ml-action'")}{span('tok-punc', ';')}
  </>,
  null,
  span('tok-comment', '// Wrap local ONNX vision, audio, or tabular models as website_* actions'),
  span('tok-comment', '// Self-hosted runtime; no CDN, no COOP/COEP headers, zero uploads'),
  <>
    {span('tok-kw', 'const')} {span('tok-id', 'action')} {span('tok-punc', '=')} {span('tok-kw', 'await')} {span('tok-fn', 'createLocalMlAction')}{span('tok-punc', '(')}{span('tok-punc', '{')}
  </>,
  <>
    {'  '}{span('tok-prop', 'modelPath')}{span('tok-punc', ':')} {span('tok-str', "'./models/leaf_model.onnx'")}{span('tok-punc', ',')}
  </>,
  <>
    {'  '}{span('tok-prop', 'configPath')}{span('tok-punc', ':')} {span('tok-str', "'./models/config.json'")}{span('tok-punc', ',')}
  </>,
  <>
    {'  '}{span('tok-prop', 'preprocessorPath')}{span('tok-punc', ':')} {span('tok-str', "'./models/preprocessor_config.json'")}{span('tok-punc', ',')}
  </>,
  <>
    {'  '}{span('tok-prop', 'actionName')}{span('tok-punc', ':')} {span('tok-str', "'diagnose_leaf'")}
  </>,
  <>{span('tok-punc', '});')}</>,
  null,
  span('tok-comment', '// Register with OAW runtime (sync, before session starts)'),
  <>
    {span('tok-id', 'window')}{span('tok-punc', '.')}{span('tok-prop', 'oawActions')} {span('tok-punc', '=')} {span('tok-id', 'window')}{span('tok-punc', '.')}{span('tok-prop', 'oawActions')} {span('tok-punc', '||')} {span('tok-punc', '{}')}{span('tok-punc', ';')}
  </>,
  <>
    {span('tok-id', 'window')}{span('tok-punc', '.')}{span('tok-prop', 'oawActions')}{span('tok-punc', '.')}{span('tok-prop', 'diagnose_leaf')} {span('tok-punc', '=')} {span('tok-id', 'action')}{span('tok-punc', ';')}
  </>,
  span('tok-comment-strong', '// Inference stays in the browser. Image bytes uploaded: 0.'),
];

const MODALITIES = [
  {
    name: 'Vision',
    detail: 'Image classifiers, detectors, leaf disease models',
    accent: 'forest',
    glyph: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z" />
        <circle cx="12" cy="12" r="3" />
      </svg>
    ),
  },
  {
    name: 'Audio',
    detail: 'Acoustic event and waveform classifiers',
    accent: 'amber',
    glyph: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 10v4" />
      </svg>
    ),
  },
  {
    name: 'Tabular',
    detail: 'Numeric risk, pricing, and recommendation models',
    accent: 'crimson',
    glyph: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3.5" y="4" width="17" height="16" rx="2.5" />
        <path d="M3.5 9.5h17M9 9.5V20M15 9.5V20" />
      </svg>
    ),
  },
];

export default function SlideQuickstart() {
  return (
    <SlideChrome number={2} chapter="QUICKSTART" footer="PACKAGES/OAW-LOCAL-ML-ACTION · 15-LINE QUICKSTART · ZERO-UPLOAD WEBSITE_* ACTION">
      <section className="s2-hero">
        <div>
          <p className="eyebrow rise-in" style={{ '--delay': '0.08s' }}>
            <span className="eyebrow-dot" /> PACKAGE QUICKSTART · <code>packages/oaw-local-ml-action</code>
          </p>
          <h1 className="rise-in" style={{ '--delay': '0.16s' }}>
            One local action. <span>Vision, audio, or tabular.</span>
          </h1>
          <p className="s2-sub rise-in" style={{ '--delay': '0.24s' }}>
            Wrap browser-side ONNX models as zero-upload <code>website_*</code> actions.
          </p>
        </div>
        <div className="s2-hero-badges stamp-in" style={{ '--delay': '0.3s' }}>
          <div className="hero-badge">
            <strong>15</strong>
            <span>LINE<br />QUICKSTART</span>
          </div>
          <div className="hero-badge hero-badge-amber">
            <strong>0 B</strong>
            <span>IMAGE BYTES<br />UPLOADED</span>
          </div>
        </div>
      </section>

      <section className="s2-grid">
        <article className="code-window rise-in" style={{ '--delay': '0.34s' }} aria-label="15-line quickstart snippet for packages/oaw-local-ml-action">
          <header className="code-head">
            <div className="code-dots" aria-hidden="true"><i /><i /><i /></div>
            <div className="code-file">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                <path d="M14 3H6.5A1.5 1.5 0 0 0 5 4.5v15A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V8l-5-5Z" />
                <path d="M14 3v5h5" />
              </svg>
              quickstart.js
            </div>
            <span className="code-pill">15 lines</span>
          </header>
          <div className="code-body" role="code">
            {CODE_LINES.map((line, index) => (
              <div
                key={index}
                className={`code-line${line === null ? ' code-line-empty' : ''}${index === 14 ? ' code-line-final' : ''}`}
                style={{ '--line': index }}
              >
                <span className="line-no">{String(index + 1).padStart(2, '0')}</span>
                <code className="line-code">{line === null ? '\u00A0' : line}</code>
              </div>
            ))}
          </div>
          <div className="code-cursor-row" aria-hidden="true">
            <span className="cursor-prompt">›</span>
            <span className="cursor-text">action registered as website_diagnose_leaf</span>
            <span className="cursor-caret" />
          </div>
        </article>

        <div className="s2-side">
          <article className="side-card modality-card rise-in" style={{ '--delay': '0.46s' }}>
            <div className="side-card-head">
              <span className="micro-label">ONE WRAPPER, THREE INPUT FAMILIES</span>
              <span className="side-index">01</span>
            </div>
            <h2>Local inputs, one action contract.</h2>
            <div className="modality-list">
              {MODALITIES.map((item, index) => (
                <div
                  key={item.name}
                  className={`modality-row modality-${item.accent}`}
                  style={{ '--row-delay': `${0.68 + index * 0.14}s` }}
                >
                  <span className="modality-icon">{item.glyph}</span>
                  <div>
                    <strong>{item.name}</strong>
                    <span>{item.detail}</span>
                  </div>
                  <span className="modality-check" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                      <path d="m5 12.5 4.2 4.2L19 6.8" />
                    </svg>
                  </span>
                </div>
              ))}
            </div>
          </article>

          <article className="side-card flow-card rise-in" style={{ '--delay': '0.58s' }}>
            <div className="side-card-head">
              <span className="micro-label">WHAT THE 15 LINES WIRE TOGETHER</span>
              <span className="side-index">02</span>
            </div>
            <div className="flow-row">
              <div className="flow-node">
                <span className="flow-kicker">MODEL FILES</span>
                <strong>ONNX + config</strong>
              </div>
              <span className="flow-arrow" aria-hidden="true">
                <svg viewBox="0 0 44 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <path d="M1 8h39M34 2l7 6-7 6" />
                </svg>
              </span>
              <div className="flow-node flow-node-primary">
                <span className="flow-kicker">BRIDGE</span>
                <strong>createLocalMlAction()</strong>
              </div>
              <span className="flow-arrow" aria-hidden="true">
                <svg viewBox="0 0 44 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <path d="M1 8h39M34 2l7 6-7 6" />
                </svg>
              </span>
              <div className="flow-node flow-node-output">
                <span className="flow-kicker">OAW RUNTIME</span>
                <strong>website_* action</strong>
              </div>
            </div>
            <div className="flow-foot">
              <span><i /> Images never leave the page</span>
              <span><i /> Registered before session start</span>
              <span><i /> Write effects still ask first</span>
            </div>
          </article>

          <div className="guarantee-grid">
            {[
              ['0 B', 'image bytes leave the browser'],
              ['No CDN', 'ONNX WASM served locally'],
              ['No COOP/COEP', 'single-threaded WASM'],
              ['Portable base', 'works at root or subpath'],
            ].map(([value, label], index) => (
              <article
                key={value}
                className="guarantee-card rise-in"
                style={{ '--delay': `${0.7 + index * 0.08}s` }}
              >
                <strong>{value}</strong>
                <span>{label}</span>
              </article>
            ))}
          </div>
        </div>
      </section>
    </SlideChrome>
  );
}
