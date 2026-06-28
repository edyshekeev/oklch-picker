import React, { useState, useEffect, useCallback } from 'react';

// ====================================================================
// Color math: OKLCH ↔ sRGB
// Matrices: Björn Ottosson, https://bottosson.github.io/posts/oklab/
// Gamut mapping: chroma reduction by bisection (CSS Color 4 approach,
// minus the ΔE refinement — for our purposes the chroma-reduced result
// is what we want to show).
// ====================================================================

function oklchToLinearSrgb(L, C, H) {
  const hRad = (H * Math.PI) / 180;
  const a = C * Math.cos(hRad);
  const b = C * Math.sin(hRad);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const lc = l_ * l_ * l_;
  const mc = m_ * m_ * m_;
  const sc = s_ * s_ * s_;
  return [
    +4.0767416621 * lc - 3.3077115913 * mc + 0.2309699292 * sc,
    -1.2684380046 * lc + 2.6097574011 * mc - 0.3413193965 * sc,
    -0.0041960863 * lc - 0.7034186147 * mc + 1.7076147010 * sc,
  ];
}

function linearSrgbToOklch(r, g, b) {
  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;
  const l_ = Math.cbrt(l);
  const m_ = Math.cbrt(m);
  const s_ = Math.cbrt(s);
  const L = 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_;
  const aLab = 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_;
  const bLab = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_;
  const C = Math.hypot(aLab, bLab);
  let H = (Math.atan2(bLab, aLab) * 180) / Math.PI;
  if (H < 0) H += 360;
  return [L, C, H];
}

const gammaEncode = (x) =>
  x >= 0.0031308 ? 1.055 * Math.pow(x, 1 / 2.4) - 0.055 : 12.92 * x;
const gammaDecode = (x) =>
  x >= 0.04045 ? Math.pow((x + 0.055) / 1.055, 2.4) : x / 12.92;

function oklchToSrgb(L, C, H) {
  const [r, g, b] = oklchToLinearSrgb(L, C, H);
  return [gammaEncode(r), gammaEncode(g), gammaEncode(b)];
}

function srgbToOklch(r, g, b) {
  return linearSrgbToOklch(gammaDecode(r), gammaDecode(g), gammaDecode(b));
}

function isInGamut(L, C, H, eps = 1e-4) {
  const [r, g, b] = oklchToLinearSrgb(L, C, H);
  return (
    r >= -eps && r <= 1 + eps &&
    g >= -eps && g <= 1 + eps &&
    b >= -eps && b <= 1 + eps
  );
}

// Reduce chroma until we're inside sRGB, keeping L and H.
function clampToGamut(L, C, H) {
  if (isInGamut(L, C, H)) return [L, C, H];
  if (L <= 0) return [0, 0, H];
  if (L >= 1) return [1, 0, H];
  let lo = 0;
  let hi = C;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (isInGamut(L, mid, H)) lo = mid;
    else hi = mid;
  }
  return [L, lo, H];
}

// ====================================================================
// CSS color string parsing & formatting
// Accepts both legacy (commas) and modern (whitespace + slash) syntax.
// ====================================================================

function parseColorString(input) {
  const s = (input || '').trim().toLowerCase();
  if (!s) return null;

  // Hex: #rgb, #rgba, #rrggbb, #rrggbbaa (# optional).
  let m = s.match(/^#?([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/);
  if (m) {
    const hex = m[1];
    const short = hex.length === 3 || hex.length === 4;
    const byte = (i) => {
      const pair = short ? hex[i] + hex[i] : hex.slice(i * 2, i * 2 + 2);
      return parseInt(pair, 16) / 255;
    };
    const r = byte(0);
    const g = byte(1);
    const b = byte(2);
    const pA = hex.length === 4 || hex.length === 8 ? byte(3) : 1;
    const [pL, pC, pH] = srgbToOklch(r, g, b);
    return { l: pL, c: pC, h: pH, a: pA };
  }

  m = s.match(/^oklch\s*\(\s*([^)]+?)\s*\)$/);
  if (m) {
    const [main, alphaPart] = m[1].split('/').map((x) => x.trim());
    const parts = main.split(/[,\s]+/).filter(Boolean);
    if (parts.length < 3) return null;
    const pL = parts[0].endsWith('%') ? parseFloat(parts[0]) / 100 : parseFloat(parts[0]);
    const pC = parseFloat(parts[1]);
    const pH = parseFloat(parts[2]);
    let pA = 1;
    if (alphaPart) {
      pA = alphaPart.endsWith('%') ? parseFloat(alphaPart) / 100 : parseFloat(alphaPart);
    } else if (parts[3] !== undefined) {
      pA = parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]);
    }
    if ([pL, pC, pH, pA].some(Number.isNaN)) return null;
    return {
      l: Math.max(0, Math.min(1, pL)),
      c: Math.max(0, pC),
      h: ((pH % 360) + 360) % 360,
      a: Math.max(0, Math.min(1, pA)),
    };
  }

  m = s.match(/^rgba?\s*\(\s*([^)]+?)\s*\)$/);
  if (m) {
    const [main, alphaPart] = m[1].split('/').map((x) => x.trim());
    const parts = main.split(/[,\s]+/).filter(Boolean);
    if (parts.length < 3) return null;
    const chan = (str) =>
      str.endsWith('%') ? parseFloat(str) / 100 : parseFloat(str) / 255;
    const r = chan(parts[0]);
    const g = chan(parts[1]);
    const b = chan(parts[2]);
    const aRaw = alphaPart ?? parts[3];
    let pA = 1;
    if (aRaw !== undefined) {
      pA = aRaw.endsWith('%') ? parseFloat(aRaw) / 100 : parseFloat(aRaw);
    }
    if ([r, g, b, pA].some(Number.isNaN)) return null;
    const rc = Math.max(0, Math.min(1, r));
    const gc = Math.max(0, Math.min(1, g));
    const bc = Math.max(0, Math.min(1, b));
    const [pL, pC, pH] = srgbToOklch(rc, gc, bc);
    return { l: pL, c: pC, h: pH, a: Math.max(0, Math.min(1, pA)) };
  }

  return null;
}

function formatOklchString(l, c, h, a) {
  const lStr = (l * 100).toFixed(2);
  const cStr = c.toFixed(4);
  const hStr = h.toFixed(2);
  if (a < 0.9995) return `oklch(${lStr}% ${cStr} ${hStr} / ${+a.toFixed(3)})`;
  return `oklch(${lStr}% ${cStr} ${hStr})`;
}

function formatRgbString(r, g, b, a) {
  const r255 = Math.round(Math.max(0, Math.min(1, r)) * 255);
  const g255 = Math.round(Math.max(0, Math.min(1, g)) * 255);
  const b255 = Math.round(Math.max(0, Math.min(1, b)) * 255);
  if (a < 0.9995) return `rgb(${r255} ${g255} ${b255} / ${+a.toFixed(3)})`;
  return `rgb(${r255}, ${g255}, ${b255})`;
}

function formatHexString(r, g, b, a) {
  const toHex = (x) =>
    Math.round(Math.max(0, Math.min(1, x)) * 255)
      .toString(16)
      .padStart(2, '0');
  const base = `#${toHex(r)}${toHex(g)}${toHex(b)}`;
  if (a < 0.9995) return `${base}${toHex(a)}`;
  return base;
}

// ====================================================================
// URL hash sync — #L,C,H,A
// ====================================================================

function parseHash(hash) {
  const m = (hash || '')
    .replace(/^#/, '')
    .match(/^(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)(?:,(-?[\d.]+))?$/);
  if (!m) return null;
  const l = parseFloat(m[1]);
  const c = parseFloat(m[2]);
  const h = parseFloat(m[3]);
  const a = m[4] !== undefined ? parseFloat(m[4]) : 1;
  if ([l, c, h, a].some(Number.isNaN)) return null;
  return {
    l: Math.max(0, Math.min(1, l)),
    c: Math.max(0, Math.min(0.5, c)),
    h: ((h % 360) + 360) % 360,
    a: Math.max(0, Math.min(1, a)),
  };
}

function formatHash({ l, c, h, a }) {
  const t = (n, p) => +n.toFixed(p);
  let s = `${t(l, 4)},${t(c, 4)},${t(h, 2)}`;
  if (a < 0.9995) s += `,${t(a, 3)}`;
  return s;
}

// ====================================================================
// App
// ====================================================================

const DEFAULT_COLOR = { l: 0.7, c: 0.15, h: 215, a: 1 };

function getInitialColor() {
  if (typeof window === 'undefined') return DEFAULT_COLOR;
  return parseHash(window.location.hash) || DEFAULT_COLOR;
}

export default function ColorPicker() {
  const [color, setColor] = useState(getInitialColor);
  const { l, c, h, a } = color;

  // Write the color to the URL hash (no extra history entries; no hashchange fired).
  useEffect(() => {
    const next = '#' + formatHash(color);
    if (window.location.hash !== next) {
      window.history.replaceState(null, '', next);
    }
  }, [color]);

  // React to external hash changes (back/forward, manual edits, shared links).
  useEffect(() => {
    const onHash = () => {
      const parsed = parseHash(window.location.hash);
      if (parsed) setColor(parsed);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const inGamut = isInGamut(l, c, h);
  const [mL, mC, mH] = inGamut ? [l, c, h] : clampToGamut(l, c, h);
  const [rOut, gOut, bOut] = oklchToSrgb(mL, mC, mH);

  const oklchStr = formatOklchString(l, c, h, a);
  const rgbStr = formatRgbString(rOut, gOut, bOut, a);
  const hexStr = formatHexString(rOut, gOut, bOut, a);

  const updateField = useCallback((field, value) => {
    setColor((prev) => ({ ...prev, [field]: value }));
  }, []);

  const snapToGamut = () => {
    const [sL, sC, sH] = clampToGamut(l, c, h);
    setColor({ l: sL, c: sC, h: sH, a });
  };

  const handleParse = (str) => {
    const parsed = parseColorString(str);
    if (parsed) {
      setColor(parsed);
      return true;
    }
    return false;
  };

  // Swatch uses our own clamped RGB so what's displayed and what's reported as
  // rgb() are guaranteed identical — no reliance on the browser's gamut mapping.
  const swatchBg = `rgba(${Math.round(rOut * 255)}, ${Math.round(gOut * 255)}, ${Math.round(bOut * 255)}, ${a})`;

  // Slider tracks use CSS oklch() — modern browsers (Chrome 111+, Safari 15.4+,
  // Firefox 113+) render gradient stops natively, with their own gamut mapping
  // for any out-of-sRGB stops. This is informational, so that's fine.
  const lGrad = `linear-gradient(to right, oklch(0 ${c} ${h}), oklch(0.5 ${c} ${h}), oklch(1 ${c} ${h}))`;
  const cGrad = `linear-gradient(to right, oklch(${l} 0 ${h}), oklch(${l} 0.4 ${h}))`;
  const hGrad = `linear-gradient(to right, ${Array.from({ length: 13 }, (_, i) => `oklch(${l} ${c} ${i * 30})`).join(', ')})`;
  const aGrad = `linear-gradient(to right, oklch(${l} ${c} ${h} / 0), oklch(${l} ${c} ${h} / 1))`;

  return (
    <>
      <style>{CSS}</style>
      <div className="page">
        <div className="container">
          <header className="page-header">
            <span className="brand-mark">⌗ OKLCH</span>
            <span className="brand-tag">perceptual color picker</span>
          </header>

          <div className="swatch-wrap">
            <div className="swatch-checker" />
            <div className="swatch" style={{ background: swatchBg }} />
            {!inGamut && <div className="swatch-badge">outside sRGB</div>}
          </div>

          <section className="readouts">
            <CopyRow value={oklchStr} hint="oklch" />
            <CopyRow
              value={rgbStr}
              hint={inGamut ? 'rgb' : 'rgb · mapped'}
            />
            <CopyRow
              value={hexStr}
              hint={inGamut ? 'hex' : 'hex · mapped'}
            />
          </section>

          {!inGamut && (
            <div className="gamut-warning">
              <div className="gamut-warning-text">
                This OKLCH color is outside the sRGB gamut. The swatch and{' '}
                <code>rgb()</code> readout show the nearest in-gamut equivalent —
                same L and H, chroma reduced from <code>{c.toFixed(4)}</code> to{' '}
                <code>{mC.toFixed(4)}</code>.
              </div>
              <button className="gamut-snap" onClick={snapToGamut}>
                Snap to gamut
              </button>
            </div>
          )}

          <section className="sliders">
            <Slider
              channel="L"
              label="lightness"
              value={l}
              display={l.toFixed(4)}
              min={0}
              max={1}
              step={0.0005}
              gradient={lGrad}
              onChange={(v) => updateField('l', v)}
            />
            <Slider
              channel="C"
              label="chroma"
              value={c}
              display={c.toFixed(4)}
              min={0}
              max={0.4}
              step={0.0005}
              gradient={cGrad}
              onChange={(v) => updateField('c', v)}
            />
            <Slider
              channel="H"
              label="hue"
              value={h}
              display={h.toFixed(2) + '°'}
              min={0}
              max={360}
              step={0.1}
              gradient={hGrad}
              onChange={(v) => updateField('h', v)}
            />
            <Slider
              channel="A"
              label="alpha"
              value={a}
              display={a.toFixed(3)}
              min={0}
              max={1}
              step={0.001}
              gradient={aGrad}
              onChange={(v) => updateField('a', v)}
              showCheckerboard
            />
          </section>

          <ParseInput onParse={handleParse} />
        </div>
      </div>
    </>
  );
}

function CopyRow({ value, hint }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* ignore */
    }
  };
  return (
    <button className="copy-row" onClick={handleCopy} type="button">
      <span className="copy-hint">{hint}</span>
      <span className="copy-value">{value}</span>
      <span className="copy-action">{copied ? '✓ copied' : 'copy'}</span>
    </button>
  );
}

function Slider({
  channel,
  label,
  value,
  display,
  min,
  max,
  step,
  gradient,
  onChange,
  showCheckerboard,
}) {
  return (
    <div className="slider-row">
      <div className="slider-head">
        <span className="slider-channel">{channel}</span>
        <span className="slider-label">{label}</span>
        <span className="slider-spacer" />
        <span className="slider-display">{display}</span>
      </div>
      <div
        className={`slider-track-wrap${showCheckerboard ? ' with-checker' : ''}`}
      >
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(parseFloat(e.target.value))}
          style={{ background: gradient }}
          className="oklch-slider"
          aria-label={`${channel} · ${label}`}
        />
      </div>
    </div>
  );
}

function ParseInput({ onParse }) {
  const [text, setText] = useState('');
  const [error, setError] = useState(false);
  const submit = () => {
    if (!text.trim()) return;
    if (onParse(text)) {
      setText('');
      setError(false);
    } else {
      setError(true);
    }
  };
  return (
    <div className="parser">
      <label className="parser-label">paste a color</label>
      <div className="parser-row">
        <input
          className={`parser-input${error ? ' parser-input--err' : ''}`}
          placeholder="oklch(70% 0.15 215)  ·  rgb(89, 175, 196)"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setError(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit();
          }}
        />
        <button className="parser-button" onClick={submit} type="button">
          load
        </button>
      </div>
      {error && (
        <div className="parser-error">
          couldn't parse that — expecting <code>oklch(...)</code> or{' '}
          <code>rgb(...)</code>
        </div>
      )}
    </div>
  );
}

// ====================================================================
// Styles
// ====================================================================

const CSS = `
:root {
  --bg: #0c0c0e;
  --surface: #15151a;
  --surface-hi: #1c1c22;
  --border: #26262d;
  --hairline: rgba(255,255,255,0.06);
  --text: #ece9e2;
  --text-mid: #a39e94;
  --text-low: #6b665e;
  --warning: #d4a056;
  --warning-bg: rgba(212, 160, 86, 0.07);
  --warning-border: rgba(212, 160, 86, 0.3);
  --checker-a: #1a1a1f;
  --checker-b: #232328;
}

* { box-sizing: border-box; }

.page {
  min-height: 100vh;
  background: var(--bg);
  color: var(--text);
  font-family: ui-sans-serif, system-ui, -apple-system, "SF Pro Text", "Helvetica Neue", Arial, sans-serif;
  font-feature-settings: "ss01", "cv11";
  -webkit-font-smoothing: antialiased;
  padding: 32px 20px 64px;
}

.container { max-width: 720px; margin: 0 auto; }

.page-header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 14px;
  padding-bottom: 20px;
  margin-bottom: 28px;
  border-bottom: 1px solid var(--hairline);
}
.brand-mark {
  font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
  font-size: 13px;
  letter-spacing: 0.06em;
  color: var(--text);
}
.brand-tag {
  font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
  font-size: 11px;
  letter-spacing: 0.08em;
  color: var(--text-low);
  text-transform: uppercase;
}

/* — swatch — */
.swatch-wrap {
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 7;
  margin-bottom: 18px;
  border-radius: 3px;
  overflow: hidden;
  border: 1px solid var(--hairline);
}
.swatch-checker {
  position: absolute; inset: 0;
  background-image:
    linear-gradient(45deg, var(--checker-b) 25%, transparent 25%),
    linear-gradient(-45deg, var(--checker-b) 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, var(--checker-b) 75%),
    linear-gradient(-45deg, transparent 75%, var(--checker-b) 75%);
  background-size: 18px 18px;
  background-position: 0 0, 0 9px, 9px -9px, -9px 0;
  background-color: var(--checker-a);
}
.swatch { position: absolute; inset: 0; }
.swatch-badge {
  position: absolute;
  top: 12px;
  right: 12px;
  padding: 5px 9px;
  font-family: ui-monospace, SFMono-Regular, monospace;
  font-size: 10px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--warning);
  background: rgba(12,12,14,0.82);
  border: 1px solid var(--warning);
  border-radius: 2px;
  backdrop-filter: blur(4px);
}

/* — readouts (copyable) — */
.readouts {
  display: flex;
  flex-direction: column;
  gap: 1px;
  margin-bottom: 18px;
  border: 1px solid var(--border);
  border-radius: 3px;
  overflow: hidden;
  background: var(--border);
}
.copy-row {
  display: grid;
  grid-template-columns: 84px 1fr auto;
  align-items: center;
  gap: 16px;
  padding: 13px 16px;
  background: var(--surface);
  border: none;
  text-align: left;
  cursor: pointer;
  color: inherit;
  width: 100%;
  font: inherit;
  transition: background 100ms ease;
}
.copy-row:hover { background: var(--surface-hi); }
.copy-row:focus-visible { outline: 2px solid var(--text); outline-offset: -2px; }
.copy-hint {
  font-family: ui-monospace, SFMono-Regular, monospace;
  font-size: 10px;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--text-low);
}
.copy-value {
  font-family: ui-monospace, SFMono-Regular, monospace;
  font-size: 14px;
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.copy-action {
  font-family: ui-monospace, SFMono-Regular, monospace;
  font-size: 11px;
  letter-spacing: 0.06em;
  color: var(--text-mid);
  min-width: 56px;
  text-align: right;
}

/* — gamut warning — */
.gamut-warning {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 16px;
  padding: 14px 16px;
  background: var(--warning-bg);
  border: 1px solid var(--warning-border);
  border-radius: 3px;
  margin-bottom: 22px;
}
.gamut-warning-text {
  flex: 1 1 280px;
  font-size: 13px;
  line-height: 1.55;
  color: var(--text);
}
.gamut-warning-text code {
  font-family: ui-monospace, SFMono-Regular, monospace;
  font-size: 12px;
  background: rgba(255,255,255,0.05);
  padding: 1px 5px;
  border-radius: 2px;
  color: var(--text);
}
.gamut-snap {
  flex: 0 0 auto;
  background: var(--warning);
  color: #1a140a;
  border: none;
  border-radius: 2px;
  padding: 8px 14px;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.02em;
  cursor: pointer;
}
.gamut-snap:hover { filter: brightness(1.08); }
.gamut-snap:focus-visible { outline: 2px solid var(--text); outline-offset: 2px; }

/* — sliders — */
.sliders {
  display: flex;
  flex-direction: column;
  gap: 16px;
  margin-bottom: 28px;
}
.slider-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin-bottom: 7px;
  padding: 0 2px;
}
.slider-channel {
  font-family: ui-monospace, SFMono-Regular, monospace;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.12em;
  color: var(--text);
  width: 14px;
}
.slider-label {
  font-family: ui-monospace, SFMono-Regular, monospace;
  font-size: 10px;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--text-mid);
}
.slider-spacer { flex: 1; }
.slider-display {
  font-family: ui-monospace, SFMono-Regular, monospace;
  font-size: 13px;
  color: var(--text);
  font-variant-numeric: tabular-nums;
}

.slider-track-wrap {
  position: relative;
  border-radius: 3px;
  overflow: hidden;
  border: 1px solid var(--hairline);
}
.slider-track-wrap.with-checker {
  background-image:
    linear-gradient(45deg, var(--checker-b) 25%, transparent 25%),
    linear-gradient(-45deg, var(--checker-b) 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, var(--checker-b) 75%),
    linear-gradient(-45deg, transparent 75%, var(--checker-b) 75%);
  background-size: 12px 12px;
  background-position: 0 0, 0 6px, 6px -6px, -6px 0;
  background-color: var(--checker-a);
}

.oklch-slider {
  -webkit-appearance: none;
  appearance: none;
  display: block;
  width: 100%;
  height: 36px;
  background-color: transparent;
  background-size: 100% 100%;
  background-repeat: no-repeat;
  border-radius: 2px;
  cursor: pointer;
  outline: none;
  margin: 0;
  padding: 0;
}
.oklch-slider::-webkit-slider-runnable-track { height: 36px; background: transparent; }
.oklch-slider::-moz-range-track { height: 36px; background: transparent; border: 0; }

.oklch-slider::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 7px;
  height: 44px;
  background: #fff;
  border: 1px solid #000;
  border-radius: 1px;
  cursor: grab;
  box-shadow: 0 0 0 1px rgba(255,255,255,0.5), 0 2px 4px rgba(0,0,0,0.6);
  margin-top: -4px;
}
.oklch-slider::-moz-range-thumb {
  width: 5px;
  height: 44px;
  background: #fff;
  border: 1px solid #000;
  border-radius: 1px;
  cursor: grab;
  box-shadow: 0 0 0 1px rgba(255,255,255,0.5), 0 2px 4px rgba(0,0,0,0.6);
}
.oklch-slider:focus-visible::-webkit-slider-thumb { outline: 2px solid var(--warning); outline-offset: 2px; }
.oklch-slider:focus-visible::-moz-range-thumb { outline: 2px solid var(--warning); outline-offset: 2px; }
.oklch-slider:active::-webkit-slider-thumb { cursor: grabbing; }
.oklch-slider:active::-moz-range-thumb { cursor: grabbing; }

/* — parser — */
.parser { }
.parser-label {
  display: block;
  font-family: ui-monospace, SFMono-Regular, monospace;
  font-size: 10px;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--text-mid);
  margin-bottom: 8px;
}
.parser-row { display: flex; gap: 8px; }
.parser-input {
  flex: 1;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 3px;
  padding: 10px 14px;
  color: var(--text);
  font-family: ui-monospace, SFMono-Regular, monospace;
  font-size: 13px;
  outline: none;
  transition: border-color 100ms ease;
  min-width: 0;
}
.parser-input:focus { border-color: var(--text-low); }
.parser-input--err { border-color: var(--warning); }
.parser-input::placeholder { color: var(--text-low); }
.parser-button {
  background: var(--text);
  color: var(--bg);
  border: none;
  border-radius: 3px;
  padding: 10px 18px;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.02em;
  cursor: pointer;
}
.parser-button:hover { filter: brightness(0.92); }
.parser-button:focus-visible { outline: 2px solid var(--warning); outline-offset: 2px; }
.parser-error {
  margin-top: 8px;
  font-size: 12px;
  color: var(--warning);
}
.parser-error code {
  font-family: ui-monospace, SFMono-Regular, monospace;
  background: rgba(212, 160, 86, 0.15);
  padding: 1px 5px;
  border-radius: 2px;
}

@media (max-width: 540px) {
  .page { padding: 20px 14px 48px; }
  .swatch-wrap { aspect-ratio: 4 / 3; }
  .copy-row { grid-template-columns: 64px 1fr auto; gap: 10px; padding: 12px 12px; }
  .copy-value { font-size: 12.5px; }
  .gamut-snap { width: 100%; }
}

@media (prefers-reduced-motion: reduce) {
  .copy-row, .parser-input { transition: none; }
}
`;