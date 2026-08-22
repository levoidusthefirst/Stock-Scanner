import React, { useState, useMemo, useCallback } from "react";
import { AreaChart, Area, ResponsiveContainer, YAxis, Tooltip } from "recharts";
import {
  Search, TrendingUp, TrendingDown, Minus, AlertTriangle, Loader2,
  Calculator, ClipboardPaste, Lock, Crown, X, Download, Plus, Sparkles,
} from "lucide-react";

// ---------- Design tokens ----------
const COL = {
  bg: "#0B0E11",
  bgGrad: "#0E1319",
  panel: "#14181D",
  panel2: "#1B2028",
  line: "#262C35",
  lineSoft: "#1E242C",
  text: "#E8E6E1",
  textDim: "#8B929E",
  amber: "#C9A227",
  amberBright: "#E4BC3E",
  amberSoft: "#8A741F",
  brick: "#A34A3F",
  brickSoft: "#7A362E",
  mono: "#6B7280",
};

const FONT_DISPLAY = "'Bricolage Grotesque', 'Arial Narrow', sans-serif";
const FONT_MONO = "'JetBrains Mono', 'IBM Plex Mono', monospace";
const FONT_BODY = "'Inter', system-ui, sans-serif";

// ---------- Math helpers ----------
function sma(arr, period) {
  const out = new Array(arr.length).fill(null);
  let sum = 0;
  for (let i = 0; i < arr.length; i++) {
    sum += arr[i];
    if (i >= period) sum -= arr[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

function stddev(arr, period, means) {
  const out = new Array(arr.length).fill(null);
  for (let i = period - 1; i < arr.length; i++) {
    const slice = arr.slice(i - period + 1, i + 1);
    const m = means[i];
    const variance = slice.reduce((s, v) => s + (v - m) ** 2, 0) / period;
    out[i] = Math.sqrt(variance);
  }
  return out;
}

function bollinger(closes, period = 20, mult = 2) {
  const mid = sma(closes, period);
  const sd = stddev(closes, period, mid);
  const upper = closes.map((_, i) => (mid[i] != null ? mid[i] + mult * sd[i] : null));
  const lower = closes.map((_, i) => (mid[i] != null ? mid[i] - mult * sd[i] : null));
  return { mid, upper, lower };
}

function ema(arr, period) {
  const out = new Array(arr.length).fill(null);
  const k = 2 / (period + 1);
  let prev = null;
  for (let i = 0; i < arr.length; i++) {
    if (arr[i] == null) continue;
    if (prev == null) prev = arr[i];
    else prev = arr[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

function rsi(closes, period = 14) {
  const out = new Array(closes.length).fill(null);
  let gains = 0, losses = 0;
  for (let i = 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = Math.max(diff, 0);
    const loss = Math.max(-diff, 0);
    if (i <= period) {
      gains += gain;
      losses += loss;
      if (i === period) {
        const avgGain = gains / period;
        const avgLoss = losses / period;
        out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
        gains = avgGain;
        losses = avgLoss;
      }
    } else {
      gains = (gains * (period - 1) + gain) / period;
      losses = (losses * (period - 1) + loss) / period;
      out[i] = losses === 0 ? 100 : 100 - 100 / (1 + gains / losses);
    }
  }
  return out;
}

function macd(closes) {
  const ema12 = ema(closes, 12);
  const ema26 = ema(closes, 26);
  const line = closes.map((_, i) => (ema12[i] != null && ema26[i] != null ? ema12[i] - ema26[i] : null));
  const signal = ema(line, 9);
  const hist = line.map((v, i) => (v != null && signal[i] != null ? v - signal[i] : null));
  return { line, signal, hist };
}

function lastValid(arr) {
  for (let i = arr.length - 1; i >= 0; i--) if (arr[i] != null) return arr[i];
  return null;
}

// Heuristic technical-bias score, -1 (bearish) .. +1 (bullish). NOT a prediction.
function computeBias(closes) {
  const s20 = sma(closes, 20);
  const s50 = sma(closes, 50);
  const r = rsi(closes, 14);
  const { hist } = macd(closes);
  const bb = bollinger(closes, 20, 2);

  const price = lastValid(closes);
  const S20 = lastValid(s20);
  const S50 = lastValid(s50);
  const R = lastValid(r);
  const H = lastValid(hist);
  const Hprev = hist.filter((v) => v != null).slice(-2)[0] ?? H;
  const BBu = lastValid(bb.upper);
  const BBl = lastValid(bb.lower);

  let score = 0;
  let n = 0;

  if (S20 != null) { score += price > S20 ? 1 : -1; n++; }
  if (S50 != null) { score += price > S50 ? 1 : -1; n++; }
  if (S20 != null && S50 != null) { score += S20 > S50 ? 1 : -1; n++; }
  if (R != null) {
    if (R > 70) score += -0.5;
    else if (R > 55) score += 1;
    else if (R < 30) score += 0.5;
    else if (R < 45) score += -1;
    n++;
  }
  if (H != null) {
    score += H > 0 ? 1 : -1;
    if (Hprev != null) score += H > Hprev ? 0.5 : -0.5;
    n += 1.5;
  }
  const last10 = closes.slice(-11);
  if (last10.length >= 2) {
    const chg = (last10[last10.length - 1] - last10[0]) / last10[0];
    score += Math.max(-1, Math.min(1, chg * 12));
    n++;
  }

  const norm = n > 0 ? Math.max(-1, Math.min(1, score / n)) : 0;
  return { norm, price, S20, S50, R, H, BBu, BBl };
}

function biasLabel(norm) {
  if (norm > 0.5) return { text: "Starker Aufwärtsdruck", tone: "up" };
  if (norm > 0.15) return { text: "Leichter Aufwärtsdruck", tone: "up" };
  if (norm < -0.5) return { text: "Starker Abwärtsdruck", tone: "down" };
  if (norm < -0.15) return { text: "Leichter Abwärtsdruck", tone: "down" };
  return { text: "Neutral / unklar", tone: "flat" };
}

function csvExport(name, closes, bias) {
  const rows = [
    ["Kennzahl", "Wert"],
    ["Ticker", name],
    ["Letzter Kurs", bias.price?.toFixed(2)],
    ["SMA20", bias.S20?.toFixed(2) ?? ""],
    ["SMA50", bias.S50?.toFixed(2) ?? ""],
    ["RSI14", bias.R?.toFixed(2) ?? ""],
    ["MACD-Histogramm", bias.H?.toFixed(4) ?? ""],
    ["Bollinger oben", bias.BBu?.toFixed(2) ?? ""],
    ["Bollinger unten", bias.BBl?.toFixed(2) ?? ""],
    ["Technischer Bias (-1..1)", bias.norm.toFixed(3)],
  ];
  const csv = rows.map((r) => r.join(";")).join("\n");
  const blob = new Blob([csv], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name}-indikatoren.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

// ---------- Gauge (signature element) ----------
function Gauge({ value }) {
  const angle = value * 90;
  const rad = (angle - 90) * (Math.PI / 180);
  const cx = 100, cy = 100, r = 78;
  const nx = cx + r * Math.cos(rad);
  const ny = cy + r * Math.sin(rad);
  const ticks = [-1, -0.5, 0, 0.5, 1];

  return (
    <svg viewBox="0 0 200 120" style={{ width: "100%", maxWidth: 260 }}>
      <path d="M 20 100 A 80 80 0 0 1 180 100" fill="none" stroke={COL.line} strokeWidth="10" strokeLinecap="round" />
      <path d="M 20 100 A 80 80 0 0 1 100 20" fill="none" stroke={COL.brickSoft} strokeWidth="10" strokeLinecap="round" opacity="0.55" />
      <path d="M 100 20 A 80 80 0 0 1 180 100" fill="none" stroke={COL.amberSoft} strokeWidth="10" strokeLinecap="round" opacity="0.55" />
      {ticks.map((t) => {
        const a = (t * 90 - 90) * (Math.PI / 180);
        const x1 = cx + 68 * Math.cos(a), y1 = cy + 68 * Math.sin(a);
        const x2 = cx + 82 * Math.cos(a), y2 = cy + 82 * Math.sin(a);
        return <line key={t} x1={x1} y1={y1} x2={x2} y2={y2} stroke={COL.textDim} strokeWidth="1.5" />;
      })}
      <line
        x1={cx} y1={cy} x2={nx} y2={ny}
        stroke={COL.amberBright} strokeWidth="3" strokeLinecap="round"
        style={{ transition: "all 0.6s cubic-bezier(.4,1.4,.6,1)" }}
      />
      <circle cx={cx} cy={cy} r="5" fill={COL.amberBright} />
    </svg>
  );
}

// ---------- Sparkline ----------
function Sparkline({ closes }) {
  const data = closes.map((c, i) => ({ i, c }));
  const up = closes[closes.length - 1] >= closes[0];
  return (
    <ResponsiveContainer width="100%" height={110}>
      <AreaChart data={data} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id="fillArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={up ? COL.amber : COL.brick} stopOpacity={0.35} />
            <stop offset="100%" stopColor={up ? COL.amber : COL.brick} stopOpacity={0} />
          </linearGradient>
        </defs>
        <YAxis domain={["dataMin", "dataMax"]} hide />
        <Tooltip
          contentStyle={{ background: COL.panel2, border: `1px solid ${COL.line}`, borderRadius: 6, fontFamily: FONT_MONO, fontSize: 11 }}
          labelFormatter={() => ""}
          formatter={(v) => [v.toFixed(2), "Kurs"]}
        />
        <Area type="monotone" dataKey="c" stroke={up ? COL.amber : COL.brick} strokeWidth={2} fill="url(#fillArea)" />
      </AreaChart>
    </ResponsiveContainer>
  );
}

function Stat({ label, value, sub, locked }) {
  return (
    <div style={{ background: COL.panel2, border: `1px solid ${COL.line}`, borderRadius: 8, padding: "12px 14px", position: "relative", opacity: locked ? 0.5 : 1 }}>
      <div style={{ fontFamily: FONT_BODY, fontSize: 11, color: COL.textDim, letterSpacing: 0.4, textTransform: "uppercase", display: "flex", alignItems: "center", gap: 5 }}>
        {label} {locked && <Lock size={10} />}
      </div>
      <div style={{ fontFamily: FONT_MONO, fontSize: 20, color: COL.text, marginTop: 4 }}>{locked ? "•••" : value}</div>
      {sub && <div style={{ fontFamily: FONT_BODY, fontSize: 12, color: COL.textDim, marginTop: 2 }}>{locked ? "Premium" : sub}</div>}
    </div>
  );
}

// ---------- Data fetching ----------
async function fetchYahoo(symbol) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=6mo&interval=1d`;
  const attempt = async (fetchUrl) => {
    const res = await fetch(fetchUrl);
    if (!res.ok) throw new Error("bad status");
    return res.json();
  };
  let json;
  try {
    json = await attempt(url);
  } catch (e) {
    json = await attempt(`https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`);
  }
  const result = json?.chart?.result?.[0];
  if (!result) throw new Error("keine Daten");
  const closes = result.indicators.quote[0].close.filter((c) => c != null);
  const meta = result.meta;
  if (closes.length < 30) throw new Error("zu wenig Daten");
  return { closes, name: meta.symbol, currency: meta.currency };
}

function parseManualCsv(text) {
  const rows = text.trim().split("\n").map((r) => r.trim()).filter(Boolean);
  const closes = [];
  for (const row of rows) {
    const parts = row.split(/[,;\t]/).map((p) => p.trim());
    const num = parseFloat(parts[parts.length - 1].replace(",", "."));
    if (!isNaN(num)) closes.push(num);
  }
  return closes;
}

// ---------- Position size calculator ----------
function RiskCalc() {
  const [account, setAccount] = useState("");
  const [riskPct, setRiskPct] = useState("1");
  const [entry, setEntry] = useState("");
  const [stop, setStop] = useState("");

  const result = useMemo(() => {
    const a = parseFloat(account), r = parseFloat(riskPct), e = parseFloat(entry), s = parseFloat(stop);
    if (!a || !r || !e || !s || e === s) return null;
    const riskAmount = (a * r) / 100;
    const perShareRisk = Math.abs(e - s);
    const shares = Math.floor(riskAmount / perShareRisk);
    return { riskAmount, shares, positionValue: shares * e };
  }, [account, riskPct, entry, stop]);

  const inputStyle = {
    background: COL.bg, border: `1px solid ${COL.line}`, borderRadius: 6,
    padding: "8px 10px", color: COL.text, fontFamily: FONT_MONO, fontSize: 13, width: "100%",
  };

  const field = (label, val, set, placeholder) => (
    <label style={{ display: "block" }}>
      <div style={{ fontSize: 11, color: COL.textDim, marginBottom: 4, textTransform: "uppercase", letterSpacing: 0.4 }}>{label}</div>
      <input value={val} onChange={(e) => set(e.target.value)} placeholder={placeholder} inputMode="decimal" style={inputStyle} />
    </label>
  );

  return (
    <div style={{ background: COL.panel, border: `1px solid ${COL.line}`, borderRadius: 10, padding: 18 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14 }}>
        <Calculator size={16} color={COL.amber} />
        <span style={{ fontFamily: FONT_DISPLAY, fontSize: 15, color: COL.text }}>Positionsgröße &amp; Risiko</span>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
        {field("Kontogröße (€)", account, setAccount, "z. B. 500")}
        {field("Risiko pro Trade (%)", riskPct, setRiskPct, "1")}
        {field("Einstieg (€)", entry, setEntry, "z. B. 42.50")}
        {field("Stop-Loss (€)", stop, setStop, "z. B. 41.00")}
      </div>
      {result && (
        <div style={{ marginTop: 14, paddingTop: 14, borderTop: `1px solid ${COL.line}`, display: "flex", gap: 20, flexWrap: "wrap" }}>
          <div>
            <div style={{ fontSize: 11, color: COL.textDim, textTransform: "uppercase" }}>Max. Risiko</div>
            <div style={{ fontFamily: FONT_MONO, color: COL.text, fontSize: 16 }}>{result.riskAmount.toFixed(2)} €</div>
          </div>
          <div>
            <div style={{ fontSize: 11, color: COL.textDim, textTransform: "uppercase" }}>Stückzahl</div>
            <div style={{ fontFamily: FONT_MONO, color: COL.amber, fontSize: 16 }}>{result.shares}</div>
          </div>
          <div>
            <div style={{ fontSize: 11, color: COL.textDim, textTransform: "uppercase" }}>Positionswert</div>
            <div style={{ fontFamily: FONT_MONO, color: COL.text, fontSize: 16 }}>{result.positionValue.toFixed(2)} €</div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- Pricing / Upgrade modal ----------
function UpgradeModal({ onClose, onConfirm }) {
  return (
    <div
      style={{
        position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", backdropFilter: "blur(3px)",
        display: "flex", alignItems: "center", justifyContent: "center", zIndex: 50, padding: 18,
      }}
      onClick={onClose}
    >
      <div
        style={{ background: COL.panel, border: `1px solid ${COL.line}`, borderRadius: 14, padding: 24, maxWidth: 380, width: "100%" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
          <Crown size={22} color={COL.amber} />
          <button onClick={onClose} style={{ background: "none", border: "none", cursor: "pointer", color: COL.textDim }}>
            <X size={18} />
          </button>
        </div>
        <div style={{ fontFamily: FONT_DISPLAY, fontSize: 20, fontWeight: 800, marginTop: 10 }}>Demo-Upgrade</div>
        <p style={{ fontSize: 13, color: COL.textDim, lineHeight: 1.6, marginTop: 8 }}>
          Diese Seite verarbeitet keine echten Zahlungen – es gibt kein Backend dafür. Ein Klick auf „Freischalten"
          aktiviert die Premium-Ansicht nur lokal in dieser Demo, damit du siehst, wie es aussehen würde.
          Für ein echtes Abo bräuchtest du eine Zahlungsanbindung wie Stripe.
        </p>
        <button
          onClick={onConfirm}
          style={{
            marginTop: 16, width: "100%", background: COL.amber, color: "#141414", border: "none",
            borderRadius: 8, padding: "10px 0", fontWeight: 600, fontSize: 14, cursor: "pointer",
          }}
        >
          Premium-Demo freischalten
        </button>
      </div>
    </div>
  );
}

function PricingSection({ isPremium, onUpgradeClick }) {
  const features = [
    { name: "Technische Analyse (Trend, RSI, MACD)", free: true, premium: true },
    { name: "Positionsgrößen-Rechner", free: true, premium: true },
    { name: "1 Ticker gleichzeitig", free: true, premium: false },
    { name: "Watchlist mit mehreren Tickern", free: false, premium: true },
    { name: "Bollinger Bänder", free: false, premium: true },
    { name: "CSV-Export der Kennzahlen", free: false, premium: true },
  ];

  return (
    <div style={{ marginTop: 28 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
        <Sparkles size={16} color={COL.amber} />
        <span style={{ fontFamily: FONT_DISPLAY, fontSize: 16, fontWeight: 800 }}>Mehr Übersicht mit Premium</span>
      </div>
      <p style={{ fontSize: 12.5, color: COL.textDim, marginBottom: 16 }}>
        Bessere Werkzeuge, keine besseren Prognosen — die gibt es nirgends zu kaufen.
      </p>
      <div style={{ display: "grid", gridTemplateColumns: "1fr auto auto", gap: "10px 14px", alignItems: "center" }}>
        <div />
        <div style={{ fontSize: 11, color: COL.textDim, textAlign: "center", textTransform: "uppercase" }}>Free</div>
        <div style={{ fontSize: 11, color: COL.amber, textAlign: "center", textTransform: "uppercase" }}>Premium</div>
        {features.map((f) => (
          <React.Fragment key={f.name}>
            <div style={{ fontSize: 13, color: COL.text }}>{f.name}</div>
            <div style={{ textAlign: "center", color: f.free ? COL.text : COL.line }}>{f.free ? "✓" : "—"}</div>
            <div style={{ textAlign: "center", color: f.premium ? COL.amber : COL.line }}>{f.premium ? "✓" : "—"}</div>
          </React.Fragment>
        ))}
      </div>

      <div
        style={{
          marginTop: 18, background: `linear-gradient(135deg, ${COL.panel2}, ${COL.panel})`,
          border: `1px solid ${isPremium ? COL.amberSoft : COL.line}`, borderRadius: 12, padding: 20,
          display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12,
        }}
      >
        <div>
          <div style={{ fontFamily: FONT_MONO, fontSize: 28, color: COL.text }}>
            9,99&nbsp;€ <span style={{ fontSize: 13, color: COL.textDim }}>/ Monat</span>
          </div>
          <div style={{ fontSize: 12, color: COL.textDim, marginTop: 2 }}>Jederzeit kündbar · Demo-Preis</div>
        </div>
        {isPremium ? (
          <div style={{ display: "flex", alignItems: "center", gap: 6, color: COL.amber, fontSize: 13, fontWeight: 600 }}>
            <Crown size={16} /> Premium aktiv (Demo)
          </div>
        ) : (
          <button
            onClick={onUpgradeClick}
            style={{
              background: COL.amber, color: "#141414", border: "none", borderRadius: 8,
              padding: "10px 20px", fontWeight: 600, fontSize: 14, cursor: "pointer",
              display: "flex", alignItems: "center", gap: 6,
            }}
          >
            <Crown size={15} /> Upgrade
          </button>
        )}
      </div>
    </div>
  );
}

// ---------- Main App ----------
export default function StockScanner() {
  const [symbol, setSymbol] = useState("");
  const [inputVal, setInputVal] = useState("AAPL");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [stockData, setStockData] = useState(null);
  const [showManual, setShowManual] = useState(false);
  const [manualText, setManualText] = useState("");
  const [isPremium, setIsPremium] = useState(false);
  const [showUpgrade, setShowUpgrade] = useState(false);
  const [watchlist, setWatchlist] = useState([]);

  const runFetch = useCallback(async (sym) => {
    setLoading(true);
    setError(null);
    setStockData(null);
    try {
      const data = await fetchYahoo(sym);
      setStockData(data);
    } catch (e) {
      setError("Live-Kursdaten waren nicht erreichbar (z. B. wegen Browser-Einschränkungen). Du kannst unten Kursdaten manuell einfügen.");
      setShowManual(true);
    } finally {
      setLoading(false);
    }
  }, []);

  const onSearch = (e) => {
    e.preventDefault();
    if (!inputVal.trim()) return;
    const sym = inputVal.trim().toUpperCase();
    setSymbol(sym);
    runFetch(sym);
  };

  const onManualSubmit = (e) => {
    e.preventDefault();
    const closes = parseManualCsv(manualText);
    if (closes.length < 15) {
      setError("Bitte mindestens 15 Schlusskurse einfügen (eine Zahl pro Zeile, älteste zuerst).");
      return;
    }
    setError(null);
    setStockData({ closes, name: symbol || "Manuell", currency: "" });
  };

  const addToWatchlist = () => {
    if (!isPremium || !symbol || watchlist.includes(symbol)) return;
    setWatchlist((w) => [...w, symbol]);
  };

  const bias = useMemo(() => (stockData ? computeBias(stockData.closes) : null), [stockData]);
  const label = bias ? biasLabel(bias.norm) : null;
  const toneColor = (tone) => (tone === "up" ? COL.amber : tone === "down" ? COL.brick : COL.textDim);

  return (
    <div style={{ minHeight: "100vh", background: `radial-gradient(ellipse 900px 500px at 50% -10%, ${COL.bgGrad}, ${COL.bg})`, color: COL.text, fontFamily: FONT_BODY }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@600;800&family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500;700&display=swap');
        * { box-sizing: border-box; }
        input:focus, button:focus, textarea:focus { outline: 2px solid ${COL.amber}; outline-offset: 1px; }
        button { transition: opacity 0.15s ease, transform 0.15s ease; }
        button:hover { opacity: 0.88; }
        button:active { transform: scale(0.98); }
        @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        @keyframes fadeUp { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
        .fade-in { animation: fadeUp 0.5s ease both; }
        @media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }
      `}</style>

      <div style={{ maxWidth: 760, margin: "0 auto", padding: "28px 18px 60px" }}>
        {/* Header */}
        <div style={{ marginBottom: 22 }} className="fade-in">
          <div style={{ fontFamily: FONT_MONO, fontSize: 11, color: COL.amber, letterSpacing: 2, textTransform: "uppercase" }}>
            Technische Analyse · kein Anlageberater
          </div>
          <h1 style={{ fontFamily: FONT_DISPLAY, fontWeight: 800, fontSize: 32, margin: "6px 0 0", letterSpacing: -0.5, background: `linear-gradient(90deg, ${COL.text}, ${COL.amber})`, WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent", display: "inline-block" }}>
            Kurs-Scanner
          </h1>
          <p style={{ color: COL.textDim, fontSize: 14, marginTop: 6, maxWidth: 560, lineHeight: 1.5 }}>
            Zeigt technische Indikatoren (Trend, RSI, MACD) für eine Aktie – als Momentaufnahme der Vergangenheit,
            nicht als Vorhersage. Niemand kann zuverlässig sagen, welche Aktie als Nächstes steigt.
          </p>
        </div>

        {/* Disclaimer banner */}
        <div style={{ display: "flex", gap: 10, background: "rgba(163,74,63,0.12)", border: `1px solid ${COL.brickSoft}`, borderRadius: 8, padding: "10px 12px", marginBottom: 22 }}>
          <AlertTriangle size={16} color={COL.brick} style={{ flexShrink: 0, marginTop: 2 }} />
          <div style={{ fontSize: 12.5, color: COL.textDim, lineHeight: 1.5 }}>
            Dieses Tool trifft keine Kursprognosen. Es rechnet nur historische Preisdaten in bekannte Indikatoren um.
            Vergangene Kursverläufe sagen nichts über die Zukunft aus. Keine Anlageberatung – nur zum Lernen.
          </div>
        </div>

        {/* Search */}
        <form onSubmit={onSearch} style={{ display: "flex", gap: 8, marginBottom: 10 }}>
          <div style={{ position: "relative", flex: 1 }}>
            <Search size={15} color={COL.textDim} style={{ position: "absolute", left: 12, top: 12 }} />
            <input
              value={inputVal}
              onChange={(e) => setInputVal(e.target.value)}
              placeholder="Ticker, z. B. AAPL, SAP.DE, MSFT"
              style={{ width: "100%", background: COL.panel, border: `1px solid ${COL.line}`, borderRadius: 8, padding: "10px 12px 10px 34px", color: COL.text, fontFamily: FONT_MONO, fontSize: 14 }}
            />
          </div>
          <button type="submit" style={{ background: COL.amber, color: "#141414", border: "none", borderRadius: 8, padding: "0 18px", fontFamily: FONT_BODY, fontWeight: 600, fontSize: 14, cursor: "pointer", display: "flex", alignItems: "center", gap: 6 }}>
            {loading ? <Loader2 size={15} style={{ animation: "spin 1s linear infinite" }} /> : null}
            Analysieren
          </button>
        </form>

        {isPremium && symbol && (
          <button onClick={addToWatchlist} style={{ background: "none", border: `1px dashed ${COL.line}`, color: COL.textDim, borderRadius: 6, padding: "5px 10px", fontSize: 12, cursor: "pointer", display: "flex", alignItems: "center", gap: 5, marginBottom: 16 }}>
            <Plus size={12} /> {symbol} zur Watchlist hinzufügen
          </button>
        )}

        {watchlist.length > 0 && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 20 }}>
            {watchlist.map((t) => (
              <button key={t} onClick={() => { setInputVal(t); setSymbol(t); runFetch(t); }} style={{ background: COL.panel2, border: `1px solid ${COL.line}`, color: COL.text, borderRadius: 999, padding: "4px 12px", fontSize: 12, fontFamily: FONT_MONO, cursor: "pointer" }}>
                {t}
              </button>
            ))}
          </div>
        )}

        {error && <div style={{ fontSize: 12.5, color: COL.brick, marginBottom: 14, lineHeight: 1.5 }}>{error}</div>}

        {showManual && !stockData && (
          <form onSubmit={onManualSubmit} style={{ marginBottom: 24, background: COL.panel, border: `1px solid ${COL.line}`, borderRadius: 10, padding: 16 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
              <ClipboardPaste size={15} color={COL.amber} />
              <span style={{ fontFamily: FONT_DISPLAY, fontSize: 14 }}>Schlusskurse manuell einfügen</span>
            </div>
            <p style={{ fontSize: 12, color: COL.textDim, marginBottom: 8 }}>Eine Zahl pro Zeile, älteste zuerst. Mindestens 15 Werte.</p>
            <textarea
              value={manualText}
              onChange={(e) => setManualText(e.target.value)}
              rows={6}
              placeholder={"41.20\n41.55\n42.10\n..."}
              style={{ width: "100%", background: COL.bg, border: `1px solid ${COL.line}`, borderRadius: 6, padding: 10, color: COL.text, fontFamily: FONT_MONO, fontSize: 12.5, resize: "vertical" }}
            />
            <button type="submit" style={{ marginTop: 10, background: "transparent", border: `1px solid ${COL.amber}`, color: COL.amber, borderRadius: 6, padding: "8px 14px", fontSize: 13, cursor: "pointer" }}>
              Indikatoren berechnen
            </button>
          </form>
        )}

        {stockData && bias && (
          <div className="fade-in" style={{ display: "flex", flexDirection: "column", gap: 16, marginBottom: 24 }}>
            <div style={{ background: COL.panel, border: `1px solid ${COL.line}`, borderRadius: 10, padding: 18 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: 8 }}>
                <div>
                  <div style={{ fontFamily: FONT_DISPLAY, fontSize: 20, fontWeight: 800 }}>{stockData.name}</div>
                  <div style={{ fontFamily: FONT_MONO, fontSize: 24, color: COL.text, marginTop: 2 }}>
                    {bias.price?.toFixed(2)} {stockData.currency}
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6, color: toneColor(label.tone), fontFamily: FONT_BODY, fontWeight: 600, fontSize: 13 }}>
                  {label.tone === "up" ? <TrendingUp size={16} /> : label.tone === "down" ? <TrendingDown size={16} /> : <Minus size={16} />}
                  {label.text}
                </div>
              </div>
              <div style={{ marginTop: 10 }}>
                <Sparkline closes={stockData.closes.slice(-90)} />
              </div>
              {isPremium && (
                <button onClick={() => csvExport(stockData.name, stockData.closes, bias)} style={{ marginTop: 10, background: "none", border: `1px solid ${COL.line}`, color: COL.textDim, borderRadius: 6, padding: "6px 12px", fontSize: 12, cursor: "pointer", display: "flex", alignItems: "center", gap: 6 }}>
                  <Download size={13} /> Als CSV exportieren
                </button>
              )}
            </div>

            <div style={{ background: COL.panel, border: `1px solid ${COL.line}`, borderRadius: 10, padding: 18, display: "flex", flexDirection: "column", alignItems: "center" }}>
              <div style={{ fontFamily: FONT_DISPLAY, fontSize: 14, marginBottom: 6, alignSelf: "flex-start" }}>Technischer Bias</div>
              <Gauge value={bias.norm} />
              <div style={{ display: "flex", justifyContent: "space-between", width: "100%", maxWidth: 260, fontSize: 10, color: COL.textDim, fontFamily: FONT_MONO, marginTop: -6 }}>
                <span>bärisch</span><span>neutral</span><span>bullisch</span>
              </div>
              <div style={{ fontSize: 11, color: COL.textDim, marginTop: 10, textAlign: "center", maxWidth: 380, lineHeight: 1.5 }}>
                Aggregiert Trend, RSI und MACD zu einer Zahl zwischen -1 und +1. Beschreibt nur die aktuelle
                Datenlage – kein Signal für zukünftige Kursbewegungen.
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <Stat label="SMA 20" value={bias.S20 ? bias.S20.toFixed(2) : "—"} sub={bias.S20 && bias.price > bias.S20 ? "Preis darüber" : "Preis darunter"} />
              <Stat label="SMA 50" value={bias.S50 ? bias.S50.toFixed(2) : "—"} sub={bias.S50 && bias.price > bias.S50 ? "Preis darüber" : "Preis darunter"} />
              <Stat label="RSI (14)" value={bias.R ? bias.R.toFixed(1) : "—"} sub={bias.R > 70 ? "überkauft" : bias.R < 30 ? "überverkauft" : "neutrale Zone"} />
              <Stat label="MACD-Histogramm" value={bias.H ? bias.H.toFixed(3) : "—"} sub={bias.H > 0 ? "positiv" : "negativ"} />
              <Stat label="Bollinger oben" value={bias.BBu ? bias.BBu.toFixed(2) : "—"} locked={!isPremium} />
              <Stat label="Bollinger unten" value={bias.BBl ? bias.BBl.toFixed(2) : "—"} locked={!isPremium} />
            </div>
          </div>
        )}

        <RiskCalc />

        <PricingSection isPremium={isPremium} onUpgradeClick={() => setShowUpgrade(true)} />

        <div style={{ marginTop: 28, fontSize: 11, color: COL.mono, lineHeight: 1.6, borderTop: `1px solid ${COL.line}`, paddingTop: 14 }}>
          Kursdaten (sofern abrufbar) stammen aus öffentlichen Quellen ohne Garantie auf Vollständigkeit oder
          Echtzeit-Genauigkeit. Alle Berechnungen laufen lokal in deinem Browser. Dies ist ein Lern-Werkzeug,
          keine Finanz- oder Anlageberatung. Premium ist in dieser Version eine Demo ohne echte Zahlungsabwicklung.
        </div>
      </div>

      {showUpgrade && (
        <UpgradeModal
          onClose={() => setShowUpgrade(false)}
          onConfirm={() => { setIsPremium(true); setShowUpgrade(false); }}
        />
      )}
    </div>
  );
}
