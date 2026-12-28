// Animated waveform illustration — built from plain rects with CSS animations
function Waveform({ bars = 48, playing = true }) {
  // deterministic pseudo-random heights so re-renders don't reshuffle
  const heights = React.useMemo(() => {
    const out = [];
    let s = 1;
    for (let i = 0; i < bars; i++) {
      s = (s * 9301 + 49297) % 233280;
      const r = s / 233280;
      // rhythmic envelope
      const env = 0.35 + 0.55 * Math.abs(Math.sin(i * 0.28) * Math.cos(i * 0.11));
      out.push(0.15 + r * 0.4 + env * 0.5);
    }
    return out;
  }, [bars]);

  return (
    <div className="pt-wave" aria-hidden>
      <style>{`
        .pt-wave {
          display: flex; align-items: center; justify-content: center;
          gap: 3px; height: 92px; padding: 0 8px;
        }
        .pt-wave span {
          display: block; width: 4px; border-radius: 2px;
          background: linear-gradient(180deg, var(--accent), var(--accent-2));
          transform-origin: center;
          animation: pt-bar 1.8s ease-in-out infinite;
          opacity: .9;
        }
        .pt-wave.paused span { animation-play-state: paused; }
        @keyframes pt-bar {
          0%, 100% { transform: scaleY(.35); }
          50%      { transform: scaleY(1); }
        }
      `}</style>
      {heights.map((h, i) => (
        <span key={i}
          className={playing ? "" : "paused"}
          style={{
            height: `${Math.round(h * 88)}px`,
            animationDelay: `${(i * 47) % 1800}ms`,
            opacity: 0.5 + (h * 0.5),
          }}
        />
      ))}
    </div>
  );
}

// A content "illustration" panel — used inside a message as visual context
function TalkIllustration({ title, meta }) {
  const [playing, setPlaying] = React.useState(true);
  return (
    <div className="pt-illus">
      <style>{`
        .pt-illus {
          border: 1px solid var(--rule);
          background:
            radial-gradient(120% 80% at 0% 0%, var(--accent-soft) 0%, transparent 55%),
            linear-gradient(180deg, var(--panel), var(--bg-2));
          border-radius: var(--radius);
          padding: 20px;
          display: grid;
          grid-template-columns: 1fr auto;
          gap: 20px;
          align-items: center;
          box-shadow: var(--shadow-1);
          overflow: hidden;
          position: relative;
        }
        .pt-illus::before {
          content: "";
          position: absolute; inset: 0;
          background-image:
            repeating-linear-gradient(45deg, rgba(27,26,23,.03) 0 1px, transparent 1px 9px);
          pointer-events: none;
        }
        .pt-illus-meta { position: relative; }
        .pt-illus-eye {
          font-family: var(--mono); font-size: 10.5px; letter-spacing: .12em;
          color: var(--muted); text-transform: uppercase;
        }
        .pt-illus-title {
          font-family: var(--serif); font-size: 28px; line-height: 1.1;
          margin: 6px 0 8px; color: var(--ink); font-weight: 400;
        }
        .pt-illus-sub { color: var(--ink-2); font-size: 13px; }
        .pt-illus-wave {
          position: relative; min-width: 300px;
          border-left: 1px dashed var(--rule-2); padding-left: 18px;
        }
        .pt-illus-ctrl {
          display: flex; align-items: center; gap: 10px;
          margin-top: 10px; color: var(--muted);
          font-family: var(--mono); font-size: 11px;
        }
        .pt-illus-ctrl button {
          width: 28px; height: 28px; border-radius: 999px;
          background: var(--ink); color: var(--bg);
          display: grid; place-items: center;
          transition: transform .15s ease;
        }
        .pt-illus-ctrl button:hover { transform: scale(1.06); }
        .pt-pill {
          display: inline-flex; align-items: center; gap: 6px;
          padding: 2px 8px; border-radius: 999px;
          background: var(--accent-soft); color: var(--accent-2);
          font-size: 11px; font-weight: 500;
        }
        @media (max-width: 900px) {
          .pt-illus { grid-template-columns: 1fr; }
          .pt-illus-wave { border-left: 0; padding-left: 0; border-top: 1px dashed var(--rule-2); padding-top: 16px; }
        }
      `}</style>
      <div className="pt-illus-meta">
        <div className="pt-illus-eye">Now rehearsing</div>
        <h2 className="pt-illus-title">{title}</h2>
        <div className="pt-illus-sub">{meta}</div>
        <div style={{ marginTop: 14, display: "flex", gap: 8, flexWrap: "wrap" }}>
          <span className="pt-pill"><I.Target size={12} sw={2}/> exec audience</span>
          <span className="pt-pill" style={{ background: "transparent", border: "1px solid var(--rule-2)", color: "var(--ink-2)" }}>
            tone: candid, warm
          </span>
        </div>
      </div>
      <div className="pt-illus-wave">
        <Waveform playing={playing} />
        <div className="pt-illus-ctrl">
          <button onClick={() => setPlaying(p => !p)} aria-label={playing ? "Pause" : "Play"}>
            {playing
              ? <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>
              : <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><path d="M7 5v14l12-7z"/></svg>}
          </button>
          <span>00:42 / 02:48</span>
          <span style={{ marginLeft: "auto", color: "var(--accent-2)" }}>▲ 147 wpm</span>
        </div>
      </div>
    </div>
  );
}

window.TalkIllustration = TalkIllustration;
window.Waveform = Waveform;

// Paper Trails — a grid of interactive rule/code buttons that open a detail pane
const PAPER_TRAIL_CODES = [
  { code: "NPRR",   name: "Nodal Protocol Revision Request",       count: 1287 },
  { code: "SCR",    name: "System Change Request",                  count: 412 },
  { code: "COPMGRR",name: "Commercial Ops Planning & Mkt Biz Req.", count: 58  },
  { code: "NOGRR",  name: "Nodal Operating Guide Revision Request", count: 274 },
  { code: "PGRR",   name: "Planning Guide Revision Request",        count: 118 },
  { code: "RMGRR",  name: "Retail Market Guide Revision Request",   count: 203 },
];

// "Documents Submitted" section for the center detail view — lists the issue's
// source_documents (from Summary.json), sorted by the sequence number after
// "[rule#][CAT]-". Title opens the document summary (content window); the
// download button fetches the original.
//
// source_documents is a flat list of filenames (strings) that the summarizer
// records by scanning the issue folder. We normalize each into a doc object,
// deriving download_url from the file's location in the issue folder. Objects
// (older schema, with title/download_url/summary fields) are passed through.
function DocumentsSubmittedSection({ cat, issueId, docs, onDocClick }) {
  const base = `/Power.Talks/Documents%20Database/ERCOT.MKT.RULES/${cat}/${issueId}`;
  const normalized = (Array.isArray(docs) ? docs : [])
    .map(x => (typeof x === "string" ? { file: x } : (x || {})))
    .filter(x => x.file && !/\.zip$/i.test(x.file))
    .map(x => ({ ...x, download_url: x.download_url || `${base}/${encodeURIComponent(x.file)}` }));
  const seqOf = (f) => { const m = (f || "").match(/^\d+[a-z]+[-_ ]+(\d+)/i); return m ? parseInt(m[1], 10) : 9999; };
  const list = normalized.slice().sort((a, b) => seqOf(a.file) - seqOf(b.file) || ((a.file || "") > (b.file || "") ? 1 : -1));
  return (
    <>
      <div className="nd-sec-hd">Documents Submitted</div>
      {list.length === 0
        ? <div className="nd-body">n/a</div>
        : <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {list.map((d, i) => (
              <div key={i} style={{ display: "flex", alignItems: "baseline", gap: 12 }}>
                <a href="#" onClick={(e) => { e.preventDefault(); onDocClick && onDocClick(d, issueId, cat); }}
                   title={d.file}
                   style={{ flex: 1, fontSize: "13px", color: "var(--accent-2)", textDecoration: "none", cursor: "pointer", lineHeight: 1.45 }}>
                  {d.title || (d.file || "").replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ")}
                </a>
                {d.download_url &&
                  <a href={d.download_url} download onClick={(e) => e.stopPropagation()}
                     title="Download original document"
                     style={{ flexShrink: 0, fontSize: "12px", color: "var(--muted)", textDecoration: "none" }}>⬇ download</a>}
              </div>
            ))}
          </div>}
    </>
  );
}

// Parse the flat [num, name, num, name, ...] changed-sections array into
// {num, title} rows, one per section. A token that looks like a section number
// (e.g. "28.3.1" or "23") starts a new row; any following non-number tokens are
// joined into that row's title. This tolerates messy source data — a stray
// extra title line (e.g. the "Attestation..." under Form V in NPRR1328) is
// folded into the preceding section instead of shifting every later pair.
function parseChangedSections(flat) {
  const isNum = (s) => /^\d+([.\-]\d+)*$/.test(String(s).trim());
  const rows = [];
  for (const tok of flat) {
    const t = String(tok).trim();
    if (isNum(t)) rows.push({ num: t, parts: [] });
    else if (rows.length) rows[rows.length - 1].parts.push(t);
    else rows.push({ num: "", parts: [t] });
  }
  return rows.map(r => ({ num: r.num, title: r.parts.join(" — ") }));
}

// Shared body for every market-rule detail view. All six categories render the
// same 11 sections in the same order; they differ only in the key-change title,
// the "changed sections" field name, and the category/issue id. Empty sections
// show "n/a" (never a bare header). List of Changed Sections renders one line
// per section — "[section number] [section title]" — parsed from the flat
// [num, name, num, name, ...] array via parseChangedSections.
function RuleDetailSections({ summary, cat, issueId, keyTitle, sectionsField, onDocClick }) {
  const NA = "n/a";
  const sections = summary[sectionsField] || [];
  const impacts = summary.impacts_summary || (summary.impacts || []).map(x => x.text).join(" ");
  const ia = summary.impact_analysis || [];
  const tl = summary.timeline || [];
  const cs = summary.current_status || [];
  return (
    <>
      <style>{`
        .nd-sections { font-size:12.5px; margin-bottom:10px; line-height:1.6; }
        .nd-sec-line { color:var(--ink-2); padding:1px 0; }
        .nd-sec-num { color:var(--ink); font-variant-numeric:tabular-nums; margin-right:8px; }
      `}</style>

      <h2 className="nd-title">{summary.title}</h2>

      <div className="nd-sec-hd">Executive Summary</div>
      <div className="nd-body">{summary.executive_summary || NA}</div>

      <div className="nd-sec-hd">Revision Type</div>
      <div className="nd-body">{summary.background || NA}</div>

      <div className="nd-sec-hd">{keyTitle}</div>
      <div className="nd-body">{summary.key_change || NA}</div>

      <div className="nd-sec-hd">Potential Impacts</div>
      <div className="nd-body">{impacts || NA}</div>

      <div className="nd-sec-hd">Impact Analysis</div>
      {ia.length > 0
        ? ia.map((x, i) => (
            <table key={i} className="nd-table">
              <thead><tr><th>Category</th><th>Detail</th></tr></thead>
              <tbody>{x.rows.map((row, j) => (<tr key={j}><td>{row[0]}</td><td>{row[1]}</td></tr>))}</tbody>
            </table>
          ))
        : <div className="nd-body">{NA}</div>}

      <div className="nd-sec-hd">ERCOT/IMM Opinions</div>
      {(summary.ercot_opinion || summary.imm_opinion)
        ? <div className="nd-body">
            {summary.ercot_opinion && <div style={{ marginBottom: 6 }}><b>ERCOT Opinion:</b> {summary.ercot_opinion}</div>}
            {summary.imm_opinion && <div><b>Independent Market Monitor Opinion:</b> {summary.imm_opinion}</div>}
          </div>
        : <div className="nd-body">{NA}</div>}

      <div className="nd-sec-hd">Stakeholder Discussion Timeline</div>
      {tl.length > 0
        ? <table className="nd-tl-table">
            <thead><tr><th>Date</th><th>Body</th><th>Action / Vote</th><th>Notes</th></tr></thead>
            <tbody>{tl.map((t, i) => (
              <tr key={i}>
                <td className="nd-tl-date-cell">{t.date}</td>
                <td className="nd-tl-body-cell">{t.body}</td>
                <td className="nd-tl-action-cell">{t.action}</td>
                <td>{t.notes}</td>
              </tr>
            ))}</tbody>
          </table>
        : <div className="nd-body">{NA}</div>}

      <div className="nd-sec-hd">Stakeholder Key Debates</div>
      <div className="nd-body">{summary.stakeholder_key_debates || NA}</div>

      <div className="nd-sec-hd">Current Status</div>
      {cs.length > 0
        ? cs.map((p, i) => <div key={i} className="nd-body">{p}</div>)
        : <div className="nd-body">{NA}</div>}

      <DocumentsSubmittedSection cat={cat} issueId={issueId} docs={summary.source_documents} onDocClick={onDocClick} />

      <div className="nd-sec-hd">List of Changed Sections</div>
      {sections.length > 0
        ? <div className="nd-sections">
            {parseChangedSections(sections).map((s, i) => (
              <div key={i} className="nd-sec-line">
                {s.num && <span className="nd-sec-num">{s.num}</span>}
                {s.title && <span className="nd-sec-title">{s.title}</span>}
              </div>
            ))}
          </div>
        : <div className="nd-body">{NA}</div>}
    </>
  );
}

function NprrDetailView({ nprr, onBack, onDocClick }) {
  const [summary, setSummary] = React.useState(null);
  const [loading, setLoading] = React.useState(true);
  const [error,   setError]   = React.useState(null);

  React.useEffect(() => {
    setLoading(true); setError(null); setSummary(null);
    fetch(`/Power.Talks/Documents%20Database/ERCOT.MKT.RULES/NPRR/NPRR${nprr}/Quick%20runs/NPRR${nprr}%20Summary.json`, { cache: "no-store" })
      .then(r => r.ok ? r.json() : Promise.reject(`HTTP ${r.status}`))
      .then(d => { setSummary(d); setLoading(false); })
      .catch(e => { setError(String(e)); setLoading(false); });
  }, [nprr]);

  const STATUS_COLOR = { Approved: "var(--ok)", Withdrawn: "var(--muted)", Pending: "var(--warn)" };
  const sc = summary ? (STATUS_COLOR[summary.status] || "var(--muted)") : "var(--muted)";

  return (
    <div style={{ position: "relative" }}>
      <style>{`
        .nd-head { display:flex; align-items:center; gap:10px; margin-bottom:16px; flex-wrap:wrap; }
        .nd-back {
          display:flex; align-items:center; gap:5px;
          font-family:var(--mono); font-size:11px; color:var(--muted);
          padding:5px 10px; border-radius:6px; border:1px solid var(--rule-2);
          background:var(--bg); transition:border-color .15s, color .15s; cursor:pointer;
        }
        .nd-back:hover { border-color:var(--accent); color:var(--accent); }
        .nd-num { font-family:var(--mono); font-size:13px; font-weight:700; color:var(--accent-2); letter-spacing:.04em; }
        .nd-badge { padding:2px 10px; border-radius:99px; font-size:10.5px; font-weight:600; font-family:var(--mono); letter-spacing:.06em; }
        .nd-title { font-family:var(--serif); font-size:22px; font-weight:400; color:var(--ink); line-height:1.2; margin:0 0 6px; }
        .nd-eyebrow { font-family:var(--mono); font-size:9.5px; letter-spacing:.1em; text-transform:uppercase; color:var(--muted); margin-bottom:14px; }
        .nd-sec-hd {
          font-family:var(--mono); font-size:9.5px; letter-spacing:.12em; text-transform:uppercase; color:var(--muted);
          padding-top:2px; margin:16px 0 8px;
        }
        .nd-body { font-size:13px; color:var(--ink-2); line-height:1.7; margin-bottom:10px; }
        .nd-bullets { margin:4px 0 10px; padding-left:20px; font-size:13px; color:var(--ink-2); line-height:1.7; }
        .nd-bullets li { margin-bottom:3px; }
        .nd-impact-list { display:flex; flex-direction:column; gap:6px; margin-bottom:8px; }
        .nd-impact-row { display:flex; gap:10px; font-size:12.5px; line-height:1.5; }
        .nd-impact-cat { font-weight:600; color:var(--ink); white-space:nowrap; min-width:160px; flex-shrink:0; }
        .nd-impact-txt { color:var(--ink-2); }
        .nd-ia-lbl { font-size:12px; font-weight:600; color:var(--ink-2); margin:10px 0 5px; }
        .nd-table { width:100%; border-collapse:collapse; font-size:11.5px; margin-bottom:12px; }
        .nd-table th { text-align:left; font-family:var(--mono); font-size:9.5px; letter-spacing:.08em; text-transform:uppercase; color:var(--muted); padding:5px 8px; border-bottom:1px solid var(--rule-2); }
        .nd-table td { padding:5px 8px; border-bottom:1px solid var(--rule); color:var(--ink-2); vertical-align:top; }
        .nd-table tr:last-child td { border-bottom:0; }
        .nd-table td:first-child { font-weight:600; color:var(--ink); white-space:nowrap; width:30%; }
        .nd-tl-table { width:100%; border-collapse:collapse; font-size:11px; }
        .nd-tl-table th { text-align:left; font-family:var(--mono); font-size:9px; letter-spacing:.08em; text-transform:uppercase; color:var(--muted); padding:5px 6px; border-bottom:1px solid var(--rule-2); }
        .nd-tl-table td { padding:5px 6px; border-bottom:1px solid var(--rule); color:var(--ink-2); vertical-align:top; }
        .nd-tl-table tr:last-child td { border-bottom:0; background:color-mix(in oklab,var(--ok),transparent 88%); }
        .nd-tl-table tr:last-child td { font-weight:500; color:var(--ink); }
        .nd-tl-date-cell { font-family:var(--mono); font-size:10px; white-space:nowrap; color:var(--muted); }
        .nd-tl-body-cell { font-family:var(--mono); font-size:10px; color:var(--accent-2); white-space:nowrap; }
        .nd-tl-action-cell { font-weight:600; color:var(--ink); }
        .nd-proto-tag { font-family:var(--mono); font-size:11px; color:var(--accent-2); padding:4px 10px; border-radius:6px; background:var(--accent-soft); border:1px solid var(--rule-2); display:inline-block; margin:0 4px 4px 0; }
        .nd-loading { padding:40px 0; text-align:center; color:var(--muted); font-family:var(--mono); font-size:12px; }
        .nd-error { padding:16px 0; color:var(--muted); font-family:var(--mono); font-size:11.5px; }
      `}</style>

      <div className="nd-head">
        <button className="nd-back" onClick={onBack}>← Back</button>
        {summary && <>
          <span className="nd-num">NPRR{summary.nprr_number}</span>
          <span className="nd-badge" style={{ background: sc + "22", color: sc }}>{summary.status}</span>
        </>}
      </div>

      {loading && <div className="nd-loading">Loading summary…</div>}
      {error && (() => {
        const isNetwork = error.toLowerCase().includes("failed to fetch") || error.toLowerCase().includes("networkerror");
        return (
          <div className="nd-error">
            {isNetwork
              ? <>Cannot reach server — open via <b>http://localhost</b>, not file://.<br/>Path: <code style={{fontSize:10}}>/Power.Talks/Documents Database/ERCOT.MKT.RULES/NPRR/NPRR{nprr}/Quick runs/</code></>
              : error.includes("404")
                ? <>Summary not yet generated for NPRR{nprr}. Run the <b>NPRR Summarization and Timeline of Status</b> skill to create it.</>
                : <>Could not load summary. ({error})</>
            }
          </div>
        );
      })()}

      {summary && <RuleDetailSections summary={summary} cat="NPRR" issueId={`NPRR${nprr}`} keyTitle="Key Protocol Change" sectionsField="protocol_sections" onDocClick={onDocClick} />}
    </div>
  );
}

function NprrListPanel({ code = "NPRR", label, items, maxHeight, statusColor, onNprrClick }) {
  const [query, setQuery] = React.useState("");
  const baseFolder = FOLDER_PATHS[code];
  const filtered = items
    .filter(item => {
      const q = query.trim().toLowerCase();
      if (!q) return true;
      return String(item.n).includes(q) || (item.title || "").toLowerCase().includes(q);
    })
    .sort((a, b) => b.n - a.n);
  return (
    <div className="pt-nprr-panel">
      <style>{`
        .pt-nprr-panel {
          margin-top: 14px;
          border-top: 1px dashed var(--rule-2);
          padding-top: 12px;
        }
        .pt-nprr-label-row {
          display: flex; align-items: center; gap: 8px; margin-bottom: 8px;
        }
        .pt-nprr-label {
          font-family: var(--mono); font-size: 10px; font-weight: 600;
          letter-spacing: .1em; text-transform: uppercase;
          padding: 2px 8px; border-radius: 5px;
        }
        .pt-nprr-search-wrap {
          display: flex; align-items: center; gap: 8px; margin-bottom: 6px;
        }
        .pt-nprr-search {
          flex: 1; padding: 6px 10px;
          border: 1px solid var(--rule-2); border-radius: 7px;
          background: var(--bg); color: var(--ink);
          font-family: var(--mono); font-size: 11.5px;
          outline: none; transition: border-color .15s;
        }
        .pt-nprr-search:focus { border-color: var(--accent); }
        .pt-nprr-search::placeholder { color: var(--muted); }
        .pt-nprr-count {
          font-family: var(--mono); font-size: 10.5px; color: var(--muted);
          white-space: nowrap;
        }
        .pt-nprr-list {
          overflow-y: auto; display: flex; flex-direction: column; gap: 1px;
          scrollbar-width: thin;
        }
        .pt-nprr-item {
          display: flex; align-items: center; gap: 10px;
          padding: 5px 8px; border-radius: 6px;
          border: 1px solid transparent;
          text-decoration: none; color: inherit;
          transition: background .12s, border-color .12s;
        }
        .pt-nprr-item:hover {
          background: var(--accent-soft); border-color: var(--rule-2);
        }
        .pt-nprr-num {
          font-family: var(--mono); font-size: 11px; font-weight: 600;
          color: var(--accent-2); min-width: 50px; flex-shrink: 0;
        }
        .pt-nprr-title {
          font-size: 12px; color: var(--ink-2); line-height: 1.3;
          flex: 1; min-width: 0;
          white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
        }
        .pt-nprr-item:hover .pt-nprr-title { color: var(--ink); }
        .pt-nprr-empty {
          padding: 14px; text-align: center; font-size: 12px; color: var(--muted);
        }
      `}</style>

      <div className="pt-nprr-label-row">
        <span className="pt-nprr-label" style={{ background: statusColor + "22", color: statusColor }}>
          {label}
        </span>
      </div>

      <div className="pt-nprr-search-wrap">
        <input
          className="pt-nprr-search"
          type="text"
          placeholder={`Search ${label.toLowerCase()} by number or keyword…`}
          value={query}
          onChange={e => setQuery(e.target.value)}
          spellCheck={false}
        />
        <span className="pt-nprr-count">{filtered.length} / {items.length}</span>
      </div>

      <div className="pt-nprr-list" style={{ maxHeight }}>
        {filtered.length === 0
          ? <div className="pt-nprr-empty">No matching {code}s</div>
          : filtered.map(item => (
            <div
              key={item.n}
              className="pt-nprr-item"
              onClick={() => onNprrClick ? onNprrClick(item.n) : window.open(`${baseFolder}/${code}${String(item.n).padStart((code === "NPRR" || code === "PGRR") ? 0 : 3, "0")}`, "_blank")}
              title={`${code}${item.n} — ${item.title}`}
              style={{ cursor: "pointer" }}
            >
              <span className="pt-nprr-num">{code}{(code !== "NPRR" && code !== "PGRR") ? String(item.n).padStart(3, "0") : item.n}</span>
              <span className="pt-nprr-title">{item.title || "—"}</span>
            </div>
          ))
        }
      </div>
    </div>
  );
}

function NprrPanels({ onNprrClick }) {
  const d = window.DATA || {};
  return (
    <React.Fragment>
      <NprrListPanel label="Pending"   items={d.NPRR_PENDING   || []} maxHeight="200px" statusColor="var(--warn)"   onNprrClick={onNprrClick} />
      <NprrListPanel label="Approved"  items={d.NPRR_APPROVED  || []} maxHeight="130px" statusColor="var(--ok)"     onNprrClick={onNprrClick} />
      <NprrListPanel label="Withdrawn" items={d.NPRR_WITHDRAWN || []} maxHeight="130px" statusColor="var(--muted)"  onNprrClick={onNprrClick} />
    </React.Fragment>
  );
}

function CopmgrrDetailView({ copmgrr, onBack, onDocClick }) {
  const [summary, setSummary] = React.useState(null);
  const [loading, setLoading] = React.useState(true);
  const [error,   setError]   = React.useState(null);

  React.useEffect(() => {
    setLoading(true); setError(null); setSummary(null);
    const n = String(copmgrr).padStart(3, "0");
    fetch(`/Power.Talks/Documents%20Database/ERCOT.MKT.RULES/COPMGRR/COPMGRR${n}/Quick%20runs/COPMGRR${n}%20Summary.json`, { cache: "no-store" })
      .then(r => r.ok ? r.json() : Promise.reject(`HTTP ${r.status}`))
      .then(d => { setSummary(d); setLoading(false); })
      .catch(e => { setError(String(e)); setLoading(false); });
  }, [copmgrr]);

  const STATUS_COLOR = { Approved: "var(--ok)", Withdrawn: "var(--muted)", Pending: "var(--warn)" };
  const sc = summary ? (STATUS_COLOR[summary.status] || "var(--muted)") : "var(--muted)";
  const numStr = String(copmgrr).padStart(3, "0");

  return (
    <div style={{ position: "relative" }}>
      <style>{`
        .nd-head { display:flex; align-items:center; gap:10px; margin-bottom:16px; flex-wrap:wrap; }
        .nd-back { display:flex; align-items:center; gap:5px; font-family:var(--mono); font-size:11px; color:var(--muted); padding:5px 10px; border-radius:6px; border:1px solid var(--rule-2); background:var(--bg); transition:border-color .15s, color .15s; cursor:pointer; }
        .nd-back:hover { border-color:var(--accent); color:var(--accent); }
        .nd-num { font-family:var(--mono); font-size:13px; font-weight:700; color:var(--accent-2); letter-spacing:.04em; }
        .nd-badge { padding:2px 10px; border-radius:99px; font-size:10.5px; font-weight:600; font-family:var(--mono); letter-spacing:.06em; }
        .nd-title { font-family:var(--serif); font-size:22px; font-weight:400; color:var(--ink); line-height:1.2; margin:0 0 6px; }
        .nd-eyebrow { font-family:var(--mono); font-size:9.5px; letter-spacing:.1em; text-transform:uppercase; color:var(--muted); margin-bottom:14px; }
        .nd-sec-hd { font-family:var(--mono); font-size:9.5px; letter-spacing:.12em; text-transform:uppercase; color:var(--muted); padding-top:2px; margin:16px 0 8px; }
        .nd-body { font-size:13px; color:var(--ink-2); line-height:1.7; margin-bottom:10px; }
        .nd-bullets { margin:4px 0 10px; padding-left:20px; font-size:13px; color:var(--ink-2); line-height:1.7; }
        .nd-bullets li { margin-bottom:3px; }
        .nd-impact-list { display:flex; flex-direction:column; gap:6px; margin-bottom:8px; }
        .nd-impact-row { display:flex; gap:10px; font-size:12.5px; line-height:1.5; }
        .nd-impact-cat { font-weight:600; color:var(--ink); white-space:nowrap; min-width:160px; flex-shrink:0; }
        .nd-impact-txt { color:var(--ink-2); }
        .nd-ia-lbl { font-size:12px; font-weight:600; color:var(--ink-2); margin:10px 0 5px; }
        .nd-table { width:100%; border-collapse:collapse; font-size:11.5px; margin-bottom:12px; }
        .nd-table th { text-align:left; font-family:var(--mono); font-size:9.5px; letter-spacing:.08em; text-transform:uppercase; color:var(--muted); padding:5px 8px; border-bottom:1px solid var(--rule-2); }
        .nd-table td { padding:5px 8px; border-bottom:1px solid var(--rule); color:var(--ink-2); vertical-align:top; }
        .nd-table tr:last-child td { border-bottom:0; }
        .nd-table td:first-child { font-weight:600; color:var(--ink); white-space:nowrap; width:30%; }
        .nd-tl-table { width:100%; border-collapse:collapse; font-size:11px; }
        .nd-tl-table th { text-align:left; font-family:var(--mono); font-size:9px; letter-spacing:.08em; text-transform:uppercase; color:var(--muted); padding:5px 6px; border-bottom:1px solid var(--rule-2); }
        .nd-tl-table td { padding:5px 6px; border-bottom:1px solid var(--rule); color:var(--ink-2); vertical-align:top; }
        .nd-tl-table tr:last-child td { border-bottom:0; background:color-mix(in oklab,var(--ok),transparent 88%); }
        .nd-tl-table tr:last-child td { font-weight:500; color:var(--ink); }
        .nd-tl-date-cell { font-family:var(--mono); font-size:10px; white-space:nowrap; color:var(--muted); }
        .nd-tl-body-cell { font-family:var(--mono); font-size:10px; color:var(--accent-2); white-space:nowrap; }
        .nd-tl-action-cell { font-weight:600; color:var(--ink); }
        .nd-proto-tag { font-family:var(--mono); font-size:11px; color:var(--accent-2); padding:4px 10px; border-radius:6px; background:var(--accent-soft); border:1px solid var(--rule-2); display:inline-block; margin:0 4px 4px 0; }
        .nd-loading { padding:40px 0; text-align:center; color:var(--muted); font-family:var(--mono); font-size:12px; }
        .nd-error { padding:16px 0; color:var(--muted); font-family:var(--mono); font-size:11.5px; }
      `}</style>
      <div className="nd-head">
        <button className="nd-back" onClick={onBack}>← Back</button>
        {summary && <>
          <span className="nd-num">COPMGRR{numStr}</span>
          <span className="nd-badge" style={{ background: sc + "22", color: sc }}>{summary.status}</span>
        </>}
      </div>

      {loading && <div className="nd-loading">Loading summary…</div>}
      {error && (() => {
        const isNetwork = error.toLowerCase().includes("failed to fetch") || error.toLowerCase().includes("networkerror");
        return (
          <div className="nd-error">
            {isNetwork
              ? <>Cannot reach server — open via <b>http://localhost</b>, not file://.<br/>Path: <code style={{fontSize:10}}>/Power.Talks/Documents Database/ERCOT.MKT.RULES/COPMGRR/COPMGRR{numStr}/Quick runs/</code></>
              : error.includes("404")
                ? <>Summary not yet generated for COPMGRR{numStr}. Run the <b>COPMGRR Summarization and Timeline of Status</b> skill to create it.</>
                : <>Could not load summary. ({error})</>
            }
          </div>
        );
      })()}

      {summary && <RuleDetailSections summary={summary} cat="COPMGRR" issueId={`COPMGRR${String(copmgrr).padStart(3, "0")}`} keyTitle="Key Change" sectionsField="agreement_sections" onDocClick={onDocClick} />}
    </div>
  );
}

function CopmgrrPanels({ onCopmgrrClick }) {
  const d = window.DATA || {};
  return (
    <React.Fragment>
      <NprrListPanel code="COPMGRR" label="Pending"   items={d.COPMGRR_PENDING   || []} maxHeight="200px" statusColor="var(--warn)"  onNprrClick={onCopmgrrClick} />
      <NprrListPanel code="COPMGRR" label="Approved"  items={d.COPMGRR_APPROVED  || []} maxHeight="200px" statusColor="var(--ok)"    onNprrClick={onCopmgrrClick} />
      <NprrListPanel code="COPMGRR" label="Withdrawn" items={d.COPMGRR_WITHDRAWN || []} maxHeight="130px" statusColor="var(--muted)" onNprrClick={onCopmgrrClick} />
    </React.Fragment>
  );
}

function PgrrDetailView({ pgrr, onBack, onDocClick }) {
  const [summary, setSummary] = React.useState(null);
  const [loading, setLoading] = React.useState(true);
  const [error,   setError]   = React.useState(null);

  React.useEffect(() => {
    setLoading(true); setError(null); setSummary(null);
    fetch(`/Power.Talks/Documents%20Database/ERCOT.MKT.RULES/PGRR/PGRR${pgrr}/Quick%20runs/PGRR${pgrr}%20Summary.json`, { cache: "no-store" })
      .then(r => r.ok ? r.json() : Promise.reject(`HTTP ${r.status}`))
      .then(d => { setSummary(d); setLoading(false); })
      .catch(e => { setError(String(e)); setLoading(false); });
  }, [pgrr]);

  const STATUS_COLOR = { Approved: "var(--ok)", Withdrawn: "var(--muted)", Pending: "var(--warn)" };
  const sc = summary ? (STATUS_COLOR[summary.status] || "var(--muted)") : "var(--muted)";

  return (
    <div style={{ position: "relative" }}>
      <style>{`
        .nd-head { display:flex; align-items:center; gap:10px; margin-bottom:16px; flex-wrap:wrap; }
        .nd-back { display:flex; align-items:center; gap:5px; font-family:var(--mono); font-size:11px; color:var(--muted); padding:5px 10px; border-radius:6px; border:1px solid var(--rule-2); background:var(--bg); transition:border-color .15s, color .15s; cursor:pointer; }
        .nd-back:hover { border-color:var(--accent); color:var(--accent); }
        .nd-num { font-family:var(--mono); font-size:13px; font-weight:700; color:var(--accent-2); letter-spacing:.04em; }
        .nd-badge { padding:2px 10px; border-radius:99px; font-size:10.5px; font-weight:600; font-family:var(--mono); letter-spacing:.06em; }
        .nd-title { font-family:var(--serif); font-size:22px; font-weight:400; color:var(--ink); line-height:1.2; margin:0 0 6px; }
        .nd-eyebrow { font-family:var(--mono); font-size:9.5px; letter-spacing:.1em; text-transform:uppercase; color:var(--muted); margin-bottom:14px; }
        .nd-sec-hd { font-family:var(--mono); font-size:9.5px; letter-spacing:.12em; text-transform:uppercase; color:var(--muted); padding-top:2px; margin:16px 0 8px; }
        .nd-body { font-size:13px; color:var(--ink-2); line-height:1.7; margin-bottom:10px; }
        .nd-bullets { margin:4px 0 10px; padding-left:20px; font-size:13px; color:var(--ink-2); line-height:1.7; }
        .nd-bullets li { margin-bottom:3px; }
        .nd-impact-list { display:flex; flex-direction:column; gap:6px; margin-bottom:8px; }
        .nd-impact-row { display:flex; gap:10px; font-size:12.5px; line-height:1.5; }
        .nd-impact-cat { font-weight:600; color:var(--ink); white-space:nowrap; min-width:160px; flex-shrink:0; }
        .nd-impact-txt { color:var(--ink-2); }
        .nd-ia-lbl { font-size:12px; font-weight:600; color:var(--ink-2); margin:10px 0 5px; }
        .nd-table { width:100%; border-collapse:collapse; font-size:11.5px; margin-bottom:12px; }
        .nd-table th { text-align:left; font-family:var(--mono); font-size:9.5px; letter-spacing:.08em; text-transform:uppercase; color:var(--muted); padding:5px 8px; border-bottom:1px solid var(--rule-2); }
        .nd-table td { padding:5px 8px; border-bottom:1px solid var(--rule); color:var(--ink-2); vertical-align:top; }
        .nd-table tr:last-child td { border-bottom:0; }
        .nd-table td:first-child { font-weight:600; color:var(--ink); white-space:nowrap; width:30%; }
        .nd-tl-table { width:100%; border-collapse:collapse; font-size:11px; }
        .nd-tl-table th { text-align:left; font-family:var(--mono); font-size:9px; letter-spacing:.08em; text-transform:uppercase; color:var(--muted); padding:5px 6px; border-bottom:1px solid var(--rule-2); }
        .nd-tl-table td { padding:5px 6px; border-bottom:1px solid var(--rule); color:var(--ink-2); vertical-align:top; }
        .nd-tl-table tr:last-child td { border-bottom:0; background:color-mix(in oklab,var(--ok),transparent 88%); }
        .nd-tl-table tr:last-child td { font-weight:500; color:var(--ink); }
        .nd-tl-date-cell { font-family:var(--mono); font-size:10px; white-space:nowrap; color:var(--muted); }
        .nd-tl-body-cell { font-family:var(--mono); font-size:10px; color:var(--accent-2); white-space:nowrap; }
        .nd-tl-action-cell { font-weight:600; color:var(--ink); }
        .nd-proto-tag { font-family:var(--mono); font-size:11px; color:var(--accent-2); padding:4px 10px; border-radius:6px; background:var(--accent-soft); border:1px solid var(--rule-2); display:inline-block; margin:0 4px 4px 0; }
        .nd-loading { padding:40px 0; text-align:center; color:var(--muted); font-family:var(--mono); font-size:12px; }
        .nd-error { padding:16px 0; color:var(--muted); font-family:var(--mono); font-size:11.5px; }
      `}</style>
      <div className="nd-head">
        <button className="nd-back" onClick={onBack}>← Back</button>
        {summary && <>
          <span className="nd-num">PGRR{summary.pgrr_number}</span>
          <span className="nd-badge" style={{ background: sc + "22", color: sc }}>{summary.status}</span>
        </>}
      </div>

      {loading && <div className="nd-loading">Loading summary…</div>}
      {error && (() => {
        const isNetwork = error.toLowerCase().includes("failed to fetch") || error.toLowerCase().includes("networkerror");
        return (
          <div className="nd-error">
            {isNetwork
              ? <>Cannot reach server — open via <b>http://localhost</b>, not file://.<br/>Path: <code style={{fontSize:10}}>/Power.Talks/Documents Database/ERCOT.MKT.RULES/PGRR/PGRR{pgrr}/Quick runs/</code></>
              : error.includes("404")
                ? <>Summary not yet generated for PGRR{pgrr}. Run the <b>PGRR Summarization and Timeline of Status</b> skill to create it.</>
                : <>Could not load summary. ({error})</>
            }
          </div>
        );
      })()}

      {summary && <RuleDetailSections summary={summary} cat="PGRR" issueId={`PGRR${pgrr}`} keyTitle="Revision Description" sectionsField="planning_sections" onDocClick={onDocClick} />}
    </div>
  );
}

function PgrrPanels({ onPgrrClick }) {
  const d = window.DATA || {};
  return (
    <React.Fragment>
      <NprrListPanel code="PGRR" label="Pending"   items={d.PGRR_PENDING   || []} maxHeight="200px" statusColor="var(--warn)"  onNprrClick={onPgrrClick} />
      <NprrListPanel code="PGRR" label="Approved"  items={d.PGRR_APPROVED  || []} maxHeight="200px" statusColor="var(--ok)"    onNprrClick={onPgrrClick} />
      <NprrListPanel code="PGRR" label="Withdrawn" items={d.PGRR_WITHDRAWN || []} maxHeight="130px" statusColor="var(--muted)" onNprrClick={onPgrrClick} />
    </React.Fragment>
  );
}

function ScrDetailView({ scr, onBack, onDocClick }) {
  const [summary, setSummary] = React.useState(null);
  const [loading, setLoading] = React.useState(true);
  const [error,   setError]   = React.useState(null);

  React.useEffect(() => {
    setLoading(true); setError(null); setSummary(null);
    fetch(`/Power.Talks/Documents%20Database/ERCOT.MKT.RULES/SCR/SCR${scr}/Quick%20runs/SCR${scr}%20Summary.json`, { cache: "no-store" })
      .then(r => r.ok ? r.json() : Promise.reject(`HTTP ${r.status}`))
      .then(d => { setSummary(d); setLoading(false); })
      .catch(e => { setError(String(e)); setLoading(false); });
  }, [scr]);

  const STATUS_COLOR = { Approved: "var(--ok)", Withdrawn: "var(--muted)", Rejected: "var(--warn)", Pending: "var(--warn)" };
  const sc = summary ? (STATUS_COLOR[summary.status] || "var(--muted)") : "var(--muted)";

  return (
    <div style={{ position: "relative" }}>
      <style>{`
        .nd-head { display:flex; align-items:center; gap:10px; margin-bottom:16px; flex-wrap:wrap; }
        .nd-back { display:flex; align-items:center; gap:5px; font-family:var(--mono); font-size:11px; color:var(--muted); padding:5px 10px; border-radius:6px; border:1px solid var(--rule-2); background:var(--bg); transition:border-color .15s, color .15s; cursor:pointer; }
        .nd-back:hover { border-color:var(--accent); color:var(--accent); }
        .nd-num { font-family:var(--mono); font-size:13px; font-weight:700; color:var(--accent-2); letter-spacing:.04em; }
        .nd-badge { padding:2px 10px; border-radius:99px; font-size:10.5px; font-weight:600; font-family:var(--mono); letter-spacing:.06em; }
        .nd-title { font-family:var(--serif); font-size:22px; font-weight:400; color:var(--ink); line-height:1.2; margin:0 0 6px; }
        .nd-eyebrow { font-family:var(--mono); font-size:9.5px; letter-spacing:.1em; text-transform:uppercase; color:var(--muted); margin-bottom:14px; }
        .nd-sec-hd { font-family:var(--mono); font-size:9.5px; letter-spacing:.12em; text-transform:uppercase; color:var(--muted); padding-top:2px; margin:16px 0 8px; }
        .nd-body { font-size:13px; color:var(--ink-2); line-height:1.7; margin-bottom:10px; }
        .nd-bullets { margin:4px 0 10px; padding-left:20px; font-size:13px; color:var(--ink-2); line-height:1.7; }
        .nd-bullets li { margin-bottom:3px; }
        .nd-impact-list { display:flex; flex-direction:column; gap:6px; margin-bottom:8px; }
        .nd-impact-row { display:flex; gap:10px; font-size:12.5px; line-height:1.5; }
        .nd-impact-cat { font-weight:600; color:var(--ink); white-space:nowrap; min-width:160px; flex-shrink:0; }
        .nd-impact-txt { color:var(--ink-2); }
        .nd-ia-lbl { font-size:12px; font-weight:600; color:var(--ink-2); margin:10px 0 5px; }
        .nd-table { width:100%; border-collapse:collapse; font-size:11.5px; margin-bottom:12px; }
        .nd-table th { text-align:left; font-family:var(--mono); font-size:9.5px; letter-spacing:.08em; text-transform:uppercase; color:var(--muted); padding:5px 8px; border-bottom:1px solid var(--rule-2); }
        .nd-table td { padding:5px 8px; border-bottom:1px solid var(--rule); color:var(--ink-2); vertical-align:top; }
        .nd-table tr:last-child td { border-bottom:0; }
        .nd-table td:first-child { font-weight:600; color:var(--ink); white-space:nowrap; width:30%; }
        .nd-tl-table { width:100%; border-collapse:collapse; font-size:11px; }
        .nd-tl-table th { text-align:left; font-family:var(--mono); font-size:9px; letter-spacing:.08em; text-transform:uppercase; color:var(--muted); padding:5px 6px; border-bottom:1px solid var(--rule-2); }
        .nd-tl-table td { padding:5px 6px; border-bottom:1px solid var(--rule); color:var(--ink-2); vertical-align:top; }
        .nd-tl-table tr:last-child td { border-bottom:0; background:color-mix(in oklab,var(--ok),transparent 88%); }
        .nd-tl-table tr:last-child td { font-weight:500; color:var(--ink); }
        .nd-tl-date-cell { font-family:var(--mono); font-size:10px; white-space:nowrap; color:var(--muted); }
        .nd-tl-body-cell { font-family:var(--mono); font-size:10px; color:var(--accent-2); white-space:nowrap; }
        .nd-tl-action-cell { font-weight:600; color:var(--ink); }
        .nd-proto-tag { font-family:var(--mono); font-size:11px; color:var(--accent-2); padding:4px 10px; border-radius:6px; background:var(--accent-soft); border:1px solid var(--rule-2); display:inline-block; margin:0 4px 4px 0; }
        .nd-loading { padding:40px 0; text-align:center; color:var(--muted); font-family:var(--mono); font-size:12px; }
        .nd-error { padding:16px 0; color:var(--muted); font-family:var(--mono); font-size:11.5px; }
      `}</style>
      <div className="nd-head">
        <button className="nd-back" onClick={onBack}>← Back</button>
        {summary && <>
          <span className="nd-num">SCR{summary.scr_number}</span>
          <span className="nd-badge" style={{ background: sc + "22", color: sc }}>{summary.status}</span>
        </>}
      </div>

      {loading && <div className="nd-loading">Loading summary…</div>}
      {error && (() => {
        const isNetwork = error.toLowerCase().includes("failed to fetch") || error.toLowerCase().includes("networkerror");
        return (
          <div className="nd-error">
            {isNetwork
              ? <>Cannot reach server — open via <b>http://localhost</b>, not file://.<br/>Path: <code style={{fontSize:10}}>/Power.Talks/Documents Database/ERCOT.MKT.RULES/SCR/SCR{scr}/Quick runs/</code></>
              : error.includes("404")
                ? <>Summary not yet generated for SCR{scr}. Run the <b>SCR Summarization and Timeline of Status</b> skill to create it.</>
                : <>Could not load summary. ({error})</>
            }
          </div>
        );
      })()}

      {summary && <RuleDetailSections summary={summary} cat="SCR" issueId={`SCR${scr}`} keyTitle="Key System Change" sectionsField="systems_affected" onDocClick={onDocClick} />}
    </div>
  );
}

function ScrPanels({ onScrClick }) {
  const d = window.DATA || {};
  return (
    <React.Fragment>
      <NprrListPanel code="SCR" label="Approved"  items={d.SCR_APPROVED  || []} maxHeight="200px" statusColor="var(--ok)"    onNprrClick={onScrClick} />
      <NprrListPanel code="SCR" label="Withdrawn" items={d.SCR_WITHDRAWN || []} maxHeight="130px" statusColor="var(--muted)" onNprrClick={onScrClick} />
      <NprrListPanel code="SCR" label="Rejected"  items={d.SCR_REJECTED  || []} maxHeight="80px"  statusColor="var(--warn)"  onNprrClick={onScrClick} />
    </React.Fragment>
  );
}

function NogrDetailView({ nogrr, onBack, onDocClick }) {
  const [summary, setSummary] = React.useState(null);
  const [loading, setLoading] = React.useState(true);
  const [error,   setError]   = React.useState(null);

  React.useEffect(() => {
    setLoading(true); setError(null); setSummary(null);
    fetch(`/Power.Talks/Documents%20Database/ERCOT.MKT.RULES/NOGRR/NOGRR${nogrr}/Quick%20runs/NOGRR${nogrr}%20Summary.json`, { cache: "no-store" })
      .then(r => r.ok ? r.json() : Promise.reject(`HTTP ${r.status}`))
      .then(d => { setSummary(d); setLoading(false); })
      .catch(e => { setError(String(e)); setLoading(false); });
  }, [nogrr]);

  const STATUS_COLOR = { Approved: "var(--ok)", Withdrawn: "var(--muted)", Rejected: "var(--warn)", Pending: "var(--warn)" };
  const sc = summary ? (STATUS_COLOR[summary.status] || "var(--muted)") : "var(--muted)";

  return (
    <div style={{ position: "relative" }}>
      <style>{`
        .nd-head { display:flex; align-items:center; gap:10px; margin-bottom:16px; flex-wrap:wrap; }
        .nd-back { display:flex; align-items:center; gap:5px; font-family:var(--mono); font-size:11px; color:var(--muted); padding:5px 10px; border-radius:6px; border:1px solid var(--rule-2); background:var(--bg); transition:border-color .15s, color .15s; cursor:pointer; }
        .nd-back:hover { border-color:var(--accent); color:var(--accent); }
        .nd-num { font-family:var(--mono); font-size:13px; font-weight:700; color:var(--accent-2); letter-spacing:.04em; }
        .nd-badge { padding:2px 10px; border-radius:99px; font-size:10.5px; font-weight:600; font-family:var(--mono); letter-spacing:.06em; }
        .nd-title { font-family:var(--serif); font-size:22px; font-weight:400; color:var(--ink); line-height:1.2; margin:0 0 6px; }
        .nd-eyebrow { font-family:var(--mono); font-size:9.5px; letter-spacing:.1em; text-transform:uppercase; color:var(--muted); margin-bottom:14px; }
        .nd-sec-hd { font-family:var(--mono); font-size:9.5px; letter-spacing:.12em; text-transform:uppercase; color:var(--muted); padding-top:2px; margin:16px 0 8px; }
        .nd-body { font-size:13px; color:var(--ink-2); line-height:1.7; margin-bottom:10px; }
        .nd-bullets { margin:4px 0 10px; padding-left:20px; font-size:13px; color:var(--ink-2); line-height:1.7; }
        .nd-bullets li { margin-bottom:3px; }
        .nd-impact-list { display:flex; flex-direction:column; gap:6px; margin-bottom:8px; }
        .nd-impact-row { display:flex; gap:10px; font-size:12.5px; line-height:1.5; }
        .nd-impact-cat { font-weight:600; color:var(--ink); white-space:nowrap; min-width:160px; flex-shrink:0; }
        .nd-impact-txt { color:var(--ink-2); }
        .nd-ia-lbl { font-size:12px; font-weight:600; color:var(--ink-2); margin:10px 0 5px; }
        .nd-table { width:100%; border-collapse:collapse; font-size:11.5px; margin-bottom:12px; }
        .nd-table th { text-align:left; font-family:var(--mono); font-size:9.5px; letter-spacing:.08em; text-transform:uppercase; color:var(--muted); padding:5px 8px; border-bottom:1px solid var(--rule-2); }
        .nd-table td { padding:5px 8px; border-bottom:1px solid var(--rule); color:var(--ink-2); vertical-align:top; }
        .nd-table tr:last-child td { border-bottom:0; }
        .nd-table td:first-child { font-weight:600; color:var(--ink); white-space:nowrap; width:30%; }
        .nd-tl-table { width:100%; border-collapse:collapse; font-size:11px; }
        .nd-tl-table th { text-align:left; font-family:var(--mono); font-size:9px; letter-spacing:.08em; text-transform:uppercase; color:var(--muted); padding:5px 6px; border-bottom:1px solid var(--rule-2); }
        .nd-tl-table td { padding:5px 6px; border-bottom:1px solid var(--rule); color:var(--ink-2); vertical-align:top; }
        .nd-tl-table tr:last-child td { border-bottom:0; background:color-mix(in oklab,var(--ok),transparent 88%); }
        .nd-tl-table tr:last-child td { font-weight:500; color:var(--ink); }
        .nd-tl-date-cell { font-family:var(--mono); font-size:10px; white-space:nowrap; color:var(--muted); }
        .nd-tl-body-cell { font-family:var(--mono); font-size:10px; color:var(--accent-2); white-space:nowrap; }
        .nd-tl-action-cell { font-weight:600; color:var(--ink); }
        .nd-proto-tag { font-family:var(--mono); font-size:11px; color:var(--accent-2); padding:4px 10px; border-radius:6px; background:var(--accent-soft); border:1px solid var(--rule-2); display:inline-block; margin:0 4px 4px 0; }
        .nd-loading { padding:40px 0; text-align:center; color:var(--muted); font-family:var(--mono); font-size:12px; }
        .nd-error { padding:16px 0; color:var(--muted); font-family:var(--mono); font-size:11.5px; }
      `}</style>
      <div className="nd-head">
        <button className="nd-back" onClick={onBack}>← Back</button>
        {summary && <>
          <span className="nd-num">NOGRR{summary.nogrr_number}</span>
          <span className="nd-badge" style={{ background: sc + "22", color: sc }}>{summary.status}</span>
        </>}
      </div>
      {loading && <div className="nd-loading">Loading summary…</div>}
      {error && (() => {
        const isNetwork = error.toLowerCase().includes("failed to fetch") || error.toLowerCase().includes("networkerror");
        return (
          <div className="nd-error">
            {isNetwork
              ? <>Cannot reach server — open via <b>http://localhost</b>, not file://.<br/>Path: <code style={{fontSize:10}}>/Power.Talks/Documents Database/ERCOT.MKT.RULES/NOGRR/NOGRR{nogrr}/Quick runs/</code></>
              : error.includes("404")
                ? <>Summary not yet generated for NOGRR{nogrr}.</>
                : <>Could not load summary. ({error})</>
            }
          </div>
        );
      })()}
      {summary && <RuleDetailSections summary={summary} cat="NOGRR" issueId={`NOGRR${nogrr}`} keyTitle="Key Operating Guide Change" sectionsField="guide_sections" onDocClick={onDocClick} />}
    </div>
  );
}

function NogrPanels({ onNogrClick }) {
  const d = window.DATA || {};
  return (
    <React.Fragment>
      <NprrListPanel code="NOGRR" label="Pending"   items={d.NOGRR_PENDING   || []} maxHeight="160px" statusColor="var(--warn)"  onNprrClick={onNogrClick} />
      <NprrListPanel code="NOGRR" label="Approved"  items={d.NOGRR_APPROVED  || []} maxHeight="200px" statusColor="var(--ok)"    onNprrClick={onNogrClick} />
      <NprrListPanel code="NOGRR" label="Withdrawn" items={d.NOGRR_WITHDRAWN || []} maxHeight="130px" statusColor="var(--muted)" onNprrClick={onNogrClick} />
      <NprrListPanel code="NOGRR" label="Rejected"  items={d.NOGRR_REJECTED  || []} maxHeight="80px"  statusColor="var(--warn)"  onNprrClick={onNogrClick} />
    </React.Fragment>
  );
}

function RmgrDetailView({ rmgrr, onBack, onDocClick }) {
  const [summary, setSummary] = React.useState(null);
  const [loading, setLoading] = React.useState(true);
  const [error,   setError]   = React.useState(null);

  React.useEffect(() => {
    setLoading(true); setError(null); setSummary(null);
    fetch(`/Power.Talks/Documents%20Database/ERCOT.MKT.RULES/RMGRR/RMGRR${rmgrr}/Quick%20runs/RMGRR${rmgrr}%20Summary.json`, { cache: "no-store" })
      .then(r => r.ok ? r.json() : Promise.reject(`HTTP ${r.status}`))
      .then(d => { setSummary(d); setLoading(false); })
      .catch(e => { setError(String(e)); setLoading(false); });
  }, [rmgrr]);

  const STATUS_COLOR = { Approved: "var(--ok)", Withdrawn: "var(--muted)", Pending: "var(--warn)" };
  const sc = summary ? (STATUS_COLOR[summary.status] || "var(--muted)") : "var(--muted)";

  return (
    <div style={{ position: "relative" }}>
      <style>{`
        .nd-head { display:flex; align-items:center; gap:10px; margin-bottom:16px; flex-wrap:wrap; }
        .nd-back { display:flex; align-items:center; gap:5px; font-family:var(--mono); font-size:11px; color:var(--muted); padding:5px 10px; border-radius:6px; border:1px solid var(--rule-2); background:var(--bg); transition:border-color .15s, color .15s; cursor:pointer; }
        .nd-back:hover { border-color:var(--accent); color:var(--accent); }
        .nd-num { font-family:var(--mono); font-size:13px; font-weight:700; color:var(--accent-2); letter-spacing:.04em; }
        .nd-badge { padding:2px 10px; border-radius:99px; font-size:10.5px; font-weight:600; font-family:var(--mono); letter-spacing:.06em; }
        .nd-title { font-family:var(--serif); font-size:22px; font-weight:400; color:var(--ink); line-height:1.2; margin:0 0 6px; }
        .nd-eyebrow { font-family:var(--mono); font-size:9.5px; letter-spacing:.1em; text-transform:uppercase; color:var(--muted); margin-bottom:14px; }
        .nd-sec-hd { font-family:var(--mono); font-size:9.5px; letter-spacing:.12em; text-transform:uppercase; color:var(--muted); padding-top:2px; margin:16px 0 8px; }
        .nd-body { font-size:13px; color:var(--ink-2); line-height:1.7; margin-bottom:10px; }
        .nd-bullets { margin:4px 0 10px; padding-left:20px; font-size:13px; color:var(--ink-2); line-height:1.7; }
        .nd-bullets li { margin-bottom:3px; }
        .nd-impact-list { display:flex; flex-direction:column; gap:6px; margin-bottom:8px; }
        .nd-impact-row { display:flex; gap:10px; font-size:12.5px; line-height:1.5; }
        .nd-impact-cat { font-weight:600; color:var(--ink); white-space:nowrap; min-width:160px; flex-shrink:0; }
        .nd-impact-txt { color:var(--ink-2); }
        .nd-ia-lbl { font-size:12px; font-weight:600; color:var(--ink-2); margin:10px 0 5px; }
        .nd-table { width:100%; border-collapse:collapse; font-size:11.5px; margin-bottom:12px; }
        .nd-table th { text-align:left; font-family:var(--mono); font-size:9.5px; letter-spacing:.08em; text-transform:uppercase; color:var(--muted); padding:5px 8px; border-bottom:1px solid var(--rule-2); }
        .nd-table td { padding:5px 8px; border-bottom:1px solid var(--rule); color:var(--ink-2); vertical-align:top; }
        .nd-table tr:last-child td { border-bottom:0; }
        .nd-table td:first-child { font-weight:600; color:var(--ink); white-space:nowrap; width:30%; }
        .nd-tl-table { width:100%; border-collapse:collapse; font-size:11px; }
        .nd-tl-table th { text-align:left; font-family:var(--mono); font-size:9px; letter-spacing:.08em; text-transform:uppercase; color:var(--muted); padding:5px 6px; border-bottom:1px solid var(--rule-2); }
        .nd-tl-table td { padding:5px 6px; border-bottom:1px solid var(--rule); color:var(--ink-2); vertical-align:top; }
        .nd-tl-table tr:last-child td { border-bottom:0; background:color-mix(in oklab,var(--ok),transparent 88%); }
        .nd-tl-table tr:last-child td { font-weight:500; color:var(--ink); }
        .nd-tl-date-cell { font-family:var(--mono); font-size:10px; white-space:nowrap; color:var(--muted); }
        .nd-tl-body-cell { font-family:var(--mono); font-size:10px; color:var(--accent-2); white-space:nowrap; }
        .nd-tl-action-cell { font-weight:600; color:var(--ink); }
        .nd-proto-tag { font-family:var(--mono); font-size:11px; color:var(--accent-2); padding:4px 10px; border-radius:6px; background:var(--accent-soft); border:1px solid var(--rule-2); display:inline-block; margin:0 4px 4px 0; }
        .nd-loading { padding:40px 0; text-align:center; color:var(--muted); font-family:var(--mono); font-size:12px; }
        .nd-error { padding:16px 0; color:var(--muted); font-family:var(--mono); font-size:11.5px; }
      `}</style>
      <div className="nd-head">
        <button className="nd-back" onClick={onBack}>← Back</button>
        {summary && <>
          <span className="nd-num">RMGRR{summary.rmgrr_number}</span>
          <span className="nd-badge" style={{ background: sc + "22", color: sc }}>{summary.status}</span>
        </>}
      </div>
      {loading && <div className="nd-loading">Loading summary…</div>}
      {error && (() => {
        const isNetwork = error.toLowerCase().includes("failed to fetch") || error.toLowerCase().includes("networkerror");
        return (
          <div className="nd-error">
            {isNetwork
              ? <>Cannot reach server — open via <b>http://localhost</b>, not file://.<br/>Path: <code style={{fontSize:10}}>/Power.Talks/Documents Database/ERCOT.MKT.RULES/RMGRR/RMGRR{rmgrr}/Quick runs/</code></>
              : error.includes("404")
                ? <>Summary not yet generated for RMGRR{rmgrr}.</>
                : <>Could not load summary. ({error})</>
            }
          </div>
        );
      })()}
      {summary && <RuleDetailSections summary={summary} cat="RMGRR" issueId={`RMGRR${rmgrr}`} keyTitle="Key Market Guide Change" sectionsField="guide_sections" onDocClick={onDocClick} />}
    </div>
  );
}

function RmgrPanels({ onRmgrClick }) {
  const d = window.DATA || {};
  return (
    <React.Fragment>
      <NprrListPanel code="RMGRR" label="Pending"   items={d.RMGRR_PENDING   || []} maxHeight="120px" statusColor="var(--warn)"  onNprrClick={onRmgrClick} />
      <NprrListPanel code="RMGRR" label="Approved"  items={d.RMGRR_APPROVED  || []} maxHeight="200px" statusColor="var(--ok)"    onNprrClick={onRmgrClick} />
      <NprrListPanel code="RMGRR" label="Withdrawn" items={d.RMGRR_WITHDRAWN || []} maxHeight="130px" statusColor="var(--muted)" onNprrClick={onRmgrClick} />
    </React.Fragment>
  );
}

function DocumentSummaryView({ doc, onBack }) {
  if (!doc) return null;
  // Always render the label; show an em dash when the field wasn't extracted.
  const Row = ({ label, value }) => (
    <div style={{ marginBottom: 10 }}>
      <div style={{ fontFamily: "var(--mono)", fontSize: "9.5px", letterSpacing: ".1em", textTransform: "uppercase", color: "var(--muted)", marginBottom: 2 }}>{label}</div>
      <div style={{ fontSize: "13px", color: "var(--ink-2)", lineHeight: 1.5 }}>{value || "—"}</div>
    </div>
  );
  return (
    <div style={{ marginTop: 16, borderTop: "1px dashed var(--rule-2)", paddingTop: 14 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: 10, flexWrap: "wrap" }}>
        <a href="#" onClick={(e) => { e.preventDefault(); onBack && onBack(); }}
           style={{ fontFamily: "var(--mono)", fontSize: 11, color: "var(--accent-2)", textDecoration: "none" }}>← back to {doc.issueId}</a>
        {doc.download_url &&
          <a href={doc.download_url} download
             style={{ marginLeft: "auto", fontSize: 12, color: "var(--accent-2)", textDecoration: "none", border: "1px solid var(--rule-2)", borderRadius: 8, padding: "4px 10px" }}>
            ⬇ Download original
          </a>}
      </div>
      <div style={{ fontFamily: "var(--mono)", fontSize: 10.5, letterSpacing: ".12em", textTransform: "uppercase", color: "var(--muted)" }}>
        {doc.issueId} · Document Summary
      </div>
      <div style={{ fontFamily: "var(--serif)", fontSize: 22, lineHeight: 1.15, margin: "2px 0 10px", color: "var(--ink)" }}>
        {doc.title || (doc.file || "").replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ")}
      </div>
      <Row label="Revision Reason" value={doc.revision_reason} />
      <Row label="Description" value={doc.description || doc.summary} />
      <Row label="Justification of Revision" value={doc.justification} />
      <Row label="Detailed Background of Changes" value={doc.detailed_background} />
    </div>
  );
}

function PaperTrailsIllustration({ active, onActiveChange, onNprrClick, onCopmgrrClick, onPgrrClick, onScrClick, onNogrClick, onRmgrClick, ruleDoc, onRuleDocClick, onRuleDocClose }) {
  const activeItem = PAPER_TRAIL_CODES.find(c => c.code === active) || PAPER_TRAIL_CODES[0];
  const [selectedNprr, setSelectedNprr] = React.useState(null);
  const [selectedCopmgrr, setSelectedCopmgrr] = React.useState(null);
  const [selectedPgrr, setSelectedPgrr] = React.useState(null);
  const [selectedScr, setSelectedScr] = React.useState(null);
  const [selectedNogrr, setSelectedNogrr] = React.useState(null);
  const [selectedRmgrr, setSelectedRmgrr] = React.useState(null);

  React.useEffect(() => { setSelectedNprr(null); setSelectedCopmgrr(null); setSelectedPgrr(null); setSelectedScr(null); setSelectedNogrr(null); setSelectedRmgrr(null); }, [active]);

  const handleNprrClick = (n) => {
    setSelectedNprr(n);
    if (onNprrClick) onNprrClick(n);
  };
  const handleBack = () => {
    setSelectedNprr(null);
    if (onNprrClick) onNprrClick(null);
  };
  const handleCopmgrrClick = (n) => {
    setSelectedCopmgrr(n);
    if (onCopmgrrClick) onCopmgrrClick(n);
  };
  const handleCopmgrrBack = () => {
    setSelectedCopmgrr(null);
    if (onCopmgrrClick) onCopmgrrClick(null);
  };
  const handlePgrrClick = (n) => {
    setSelectedPgrr(n);
    if (onPgrrClick) onPgrrClick(n);
  };
  const handlePgrrBack = () => {
    setSelectedPgrr(null);
    if (onPgrrClick) onPgrrClick(null);
  };
  const handleScrClick = (n) => {
    setSelectedScr(n);
    if (onScrClick) onScrClick(n);
  };
  const handleScrBack = () => {
    setSelectedScr(null);
    if (onScrClick) onScrClick(null);
  };
  const handleNogrClick = (n) => {
    setSelectedNogrr(n);
    if (onNogrClick) onNogrClick(n);
  };
  const handleNogrBack = () => {
    setSelectedNogrr(null);
    if (onNogrClick) onNogrClick(null);
  };
  const handleRmgrClick = (n) => {
    setSelectedRmgrr(n);
    if (onRmgrClick) onRmgrClick(n);
  };
  const handleRmgrBack = () => {
    setSelectedRmgrr(null);
    if (onRmgrClick) onRmgrClick(null);
  };
  return (
    <div className="pt-paper">
      <style>{`
        .pt-paper {
          border: 1px solid var(--rule);
          background:
            radial-gradient(120% 80% at 100% 0%, var(--accent-soft) 0%, transparent 55%),
            linear-gradient(180deg, var(--panel), var(--bg-2));
          border-radius: var(--radius);
          padding: 22px;
          box-shadow: var(--shadow-1);
          position: relative; overflow: hidden;
        }
        .pt-paper-head {
          display: flex; align-items: baseline; gap: 10px; position: relative;
          margin-bottom: 16px;
        }
        .pt-paper-eye {
          font-family: var(--mono); font-size: 10.5px; letter-spacing: .14em;
          color: var(--muted); text-transform: uppercase;
        }
        .pt-paper-title {
          font-family: var(--serif); font-size: 26px; line-height: 1.1;
          margin: 2px 0 0; font-weight: 400; color: var(--ink);
        }
        .pt-paper-sub {
          color: var(--ink-2); font-size: 13px; margin-top: 4px;
        }
        .pt-paper-grid {
          position: relative;
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 8px;
          margin-top: 14px;
        }
        @media (max-width: 480px) {
          .pt-paper-grid { grid-template-columns: repeat(2, minmax(0,1fr)); }
        }
        .pt-paper-btn {
          position: relative;
          padding: 14px 10px 12px;
          border: 1px solid var(--rule-2);
          background: var(--panel);
          border-radius: 10px;
          color: var(--ink);
          font-family: var(--mono);
          font-size: 13px; font-weight: 600; letter-spacing: .02em;
          display: flex; flex-direction: column; align-items: center; gap: 4px;
          cursor: pointer;
          transition: transform .12s, border-color .15s, background .15s, color .15s;
        }
        .pt-paper-btn:hover {
          border-color: var(--accent);
          transform: translateY(-1px);
          box-shadow: var(--shadow-1);
        }
        .pt-paper-btn .n {
          font-size: 10px; font-weight: 500; color: var(--muted);
          letter-spacing: .04em;
        }
        .pt-paper-btn.is-on {
          background: var(--ink); color: var(--bg);
          border-color: var(--ink);
        }
        .pt-paper-btn.is-on .n { color: color-mix(in oklab, var(--bg), transparent 40%); }
        .pt-paper-detail {
          margin-top: 16px; padding-top: 14px;
          border-top: 1px dashed var(--rule-2);
          display: flex; align-items: center; gap: 14px;
          position: relative;
        }
        .pt-paper-detail .tag {
          font-family: var(--mono); font-size: 12px; font-weight: 600;
          padding: 4px 10px; border-radius: 6px;
          background: var(--accent-soft); color: var(--accent-2);
        }
        .pt-paper-detail .name { color: var(--ink); font-size: 14px; font-weight: 500; }
        .pt-paper-detail .count {
          margin-left: auto; font-family: var(--mono); font-size: 11px;
          color: var(--muted);
        }
      `}</style>

      <div className="pt-paper-head">
        <div>
          <div className="pt-paper-eye">Paper Trails</div>
          <h2 className="pt-paper-title">Pick a revision track</h2>
        </div>
      </div>

      <div className="pt-paper-grid">
        {PAPER_TRAIL_CODES.map(c => (
          <button key={c.code}
            className={`pt-paper-btn ${active === c.code ? "is-on" : ""}`}
            onClick={() => onActiveChange(c.code)}
            title={c.name}
          >
            <span>{c.code}</span>
            <span className="n">{c.count.toLocaleString()} docs</span>
          </button>
        ))}
      </div>

      <div className="pt-paper-detail">
        <span className="tag">{activeItem.code}</span>
        <span className="name">{activeItem.name}</span>
        <span className="count">{activeItem.count.toLocaleString()} documents on file</span>
      </div>

      {ruleDoc && <DocumentSummaryView doc={ruleDoc} onBack={onRuleDocClose} />}

      {!ruleDoc && active === "NPRR" && (
        selectedNprr
          ? <div style={{ marginTop: 16, borderTop: "1px dashed var(--rule-2)", paddingTop: 14 }}>
              <NprrDetailView nprr={selectedNprr} onBack={handleBack} onDocClick={onRuleDocClick} />
            </div>
          : <NprrPanels onNprrClick={handleNprrClick} />
      )}

      {!ruleDoc && active === "COPMGRR" && (
        selectedCopmgrr
          ? <div style={{ marginTop: 16, borderTop: "1px dashed var(--rule-2)", paddingTop: 14 }}>
              <CopmgrrDetailView copmgrr={selectedCopmgrr} onBack={handleCopmgrrBack} onDocClick={onRuleDocClick} />
            </div>
          : <CopmgrrPanels onCopmgrrClick={handleCopmgrrClick} />
      )}

      {!ruleDoc && active === "PGRR" && (
        selectedPgrr
          ? <div style={{ marginTop: 16, borderTop: "1px dashed var(--rule-2)", paddingTop: 14 }}>
              <PgrrDetailView pgrr={selectedPgrr} onBack={handlePgrrBack} onDocClick={onRuleDocClick} />
            </div>
          : <PgrrPanels onPgrrClick={handlePgrrClick} />
      )}

      {!ruleDoc && active === "SCR" && (
        selectedScr
          ? <div style={{ marginTop: 16, borderTop: "1px dashed var(--rule-2)", paddingTop: 14 }}>
              <ScrDetailView scr={selectedScr} onBack={handleScrBack} onDocClick={onRuleDocClick} />
            </div>
          : <ScrPanels onScrClick={handleScrClick} />
      )}

      {!ruleDoc && active === "NOGRR" && (
        selectedNogrr
          ? <div style={{ marginTop: 16, borderTop: "1px dashed var(--rule-2)", paddingTop: 14 }}>
              <NogrDetailView nogrr={selectedNogrr} onBack={handleNogrBack} onDocClick={onRuleDocClick} />
            </div>
          : <NogrPanels onNogrClick={handleNogrClick} />
      )}

      {!ruleDoc && active === "RMGRR" && (
        selectedRmgrr
          ? <div style={{ marginTop: 16, borderTop: "1px dashed var(--rule-2)", paddingTop: 14 }}>
              <RmgrDetailView rmgrr={selectedRmgrr} onBack={handleRmgrBack} onDocClick={onRuleDocClick} />
            </div>
          : <RmgrPanels onRmgrClick={handleRmgrClick} />
      )}
    </div>
  );
}

// Local OneDrive folder paths for codes that have downloaded document sets
const FOLDER_PATHS = {
  "NPRR":    "file:///E:/wamp64/www/Power.Talks/Documents%20Database/ERCOT.MKT.RULES/NPRR",
  "SCR":     "file:///E:/wamp64/www/Power.Talks/Documents%20Database/ERCOT.MKT.RULES/SCR",
  "NOGRR":   "file:///E:/wamp64/www/Power.Talks/Documents%20Database/ERCOT.MKT.RULES/NOGRR",
  "COPMGRR": "file:///E:/wamp64/www/Power.Talks/Documents%20Database/ERCOT.MKT.RULES/COPMGRR",
  "PGRR":    "file:///E:/wamp64/www/Power.Talks/Documents%20Database/ERCOT.MKT.RULES/PGRR",
};

window.PaperTrailsIllustration = PaperTrailsIllustration;
window.PAPER_TRAIL_CODES = PAPER_TRAIL_CODES;
window.FOLDER_PATHS = FOLDER_PATHS;

// ERCOT market home page — shown when ERCOT is selected from the ISO market list
function ERCOTHome({ onSectionChange }) {
  const LINKS = [
    { id: "paper-trails",     icon: "Book",      label: "Paper Trails",     desc: "NPRRs, NOGRRs, COPMGRRs and more"  },
    { id: "meeting-tracks",   icon: "Waveform",  label: "Meeting Tracks",   desc: "TAC, COPS, RMS committee activity"  },
    { id: "stats-illustrated",icon: "Chart",     label: "Stats Illustrator",desc: "Charts, data, and market analytics" },
    { id: "gallery",          icon: "Folder",    label: "Gallery",          desc: "Documents, filings, and archives"   },
  ];
  return (
    <div className="pt-ercot-home">
      <style>{`
        .pt-ercot-home { padding: 24px 28px 32px; max-width: 760px; margin: 0 auto; }
        .pt-ercot-hdr {
          display: flex; align-items: center; gap: 14px; margin-bottom: 22px;
        }
        .pt-ercot-logo {
          width: 48px; height: 48px; border-radius: 12px;
          background: var(--accent); display: grid; place-items: center;
          flex: 0 0 auto; color: #fff;
        }
        .pt-ercot-h1 {
          font-family: var(--serif); font-size: 32px; font-weight: 700;
          color: var(--ink); margin: 0; line-height: 1.15;
        }
        .pt-ercot-sub { color: var(--ink-2); font-size: 13px; margin-top: 2px; }
        .pt-ercot-intro { margin-bottom: 20px; }
        .pt-ercot-intro-eye {
          font-family: var(--mono); font-size: 10px; letter-spacing: .1em;
          text-transform: uppercase; color: var(--muted); font-weight: 500;
          margin-bottom: 7px;
        }
        .pt-ercot-intro-body {
          font-size: 13px; color: var(--ink-2); line-height: 1.75;
        }
        .pt-ercot-intro-divider {
          border: none; border-top: 1px dashed var(--rule-2); margin: 18px 0;
        }
        .pt-ercot-footnote {
          font-family: var(--mono); font-size: 10px; color: var(--muted);
          line-height: 1.6; margin-top: 8px;
        }
        .pt-ercot-qlbl {
          font-size: 11px; font-family: var(--mono); letter-spacing: .08em;
          text-transform: uppercase; color: var(--muted); font-weight: 500; margin-bottom: 10px;
        }
        .pt-ercot-links {
          display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px;
        }
        @media (max-width: 560px) { .pt-ercot-links { grid-template-columns: 1fr; } }
        .pt-ercot-lnk {
          display: flex; align-items: flex-start; gap: 12px;
          padding: 14px 16px; border: 1px solid var(--rule-2);
          border-radius: 10px; background: var(--panel);
          color: var(--ink); text-align: left; cursor: pointer;
          transition: border-color .15s, transform .1s, box-shadow .1s;
        }
        .pt-ercot-lnk:hover {
          border-color: var(--accent); transform: translateY(-1px); box-shadow: var(--shadow-1);
        }
        .pt-ercot-lnk-ico {
          width: 32px; height: 32px; border-radius: 8px;
          background: var(--accent-soft); display: grid; place-items: center;
          color: var(--accent-2); flex: 0 0 auto;
        }
        .pt-ercot-lnk b { display: block; font-weight: 500; font-size: 13.5px; margin-bottom: 2px; }
        .pt-ercot-lnk span { font-size: 12px; color: var(--muted); line-height: 1.4; }
      `}</style>

      <div className="pt-ercot-hdr">
        <div className="pt-ercot-logo"><I.Bolt size={22}/></div>
        <div>
          <h1 className="pt-ercot-h1">ERCOT</h1>
          <div className="pt-ercot-sub">Electric Reliability Council of Texas</div>
        </div>
      </div>

      <div className="pt-ercot-intro">
        <div className="pt-ercot-intro-eye">About ERCOT</div>
        <div className="pt-ercot-intro-body">
          ERCOT (Electric Reliability Council of Texas) is the independent system operator (ISO) for roughly 90% of Texas's electric load, managing over 104,850 MW of generation capacity and serving more than 27 million customers. As a non-profit, member-governed organization, ERCOT operates one of the largest competitive wholesale electricity markets in North America. The market is energy-only — there is no separate capacity market — relying instead on real-time scarcity pricing and ancillary service markets to maintain grid reliability and incentivize investment in generation resources. ERCOT is unique among U.S. ISOs in operating an intrastate grid largely isolated from neighboring interconnections, giving Texas significant autonomy over its own market design. Most recently, ERCOT launched Real-Time Co-optimization with Batteries (RTC-B), a landmark market enhancement that simultaneously optimizes energy and ancillary service awards for battery storage resources in the real-time market — enabling batteries to provide multiple grid services at once and significantly improving the efficiency of storage dispatch across the grid.
        </div>
        <div className="pt-ercot-footnote">
          Grid statistics as of August 2026. Source: ERCOT Fact Sheet (ercot.com).
        </div>
      </div>

      <hr className="pt-ercot-intro-divider"/>

      <div className="pt-ercot-intro">
        <div className="pt-ercot-intro-eye">Market Rules &amp; Stakeholder Process</div>
        <div className="pt-ercot-intro-body">
          ERCOT's market rules are codified in the Nodal Protocols and several associated guides — the Planning Guide, Operating Guide, Retail Market Guide, Verifiable Cost Manual, and others. Changes to these rules are proposed through standardized revision requests submitted by any market participant, ERCOT staff, or the Public Utility Commission of Texas (PUCT): NPRRs (Nodal Protocol), NOGRRs (Operating Guide), PGRRs (Planning Guide), COPMGRRs (Commercial Operations), and more. Each request advances through a structured stakeholder review — working groups and subcommittees (WMS, COPS, RMS, PRS) analyze and discuss the proposal, which then proceeds to the Technical Advisory Committee (TAC) for recommendation. TAC sends approved revisions to the ERCOT Board of Directors for final vote. The PUCT holds ultimate regulatory authority and may direct or override Board decisions on significant market design matters.
        </div>
      </div>

      <hr className="pt-ercot-intro-divider"/>

      <div className="pt-ercot-qlbl">Quick Access</div>
      <div className="pt-ercot-links">
        {LINKS.map(l => {
          const Ico = I[l.icon];
          return (
            <button key={l.id} className="pt-ercot-lnk" onClick={() => onSectionChange && onSectionChange(l.id)}>
              <div className="pt-ercot-lnk-ico"><Ico size={16}/></div>
              <div><b>{l.label}</b><span>{l.desc}</span></div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

window.ERCOTHome = ERCOTHome;

// ─── Stats Illustrator ───────────────────────────────────────────────────────
// Rolling 7-day ERCOT market & grid dashboard, read live from the WAMP PHP
// endpoint (html/api/stats_dashboard.php → MySQL stats_illustrator).
//
// Day-ahead and real-time are drawn ON THE SAME AXES, so the basis between
// them is visible as a gap rather than something you have to hold in your head
// while switching views. The one exception is congestion rent, where the two
// markets bind different constraints and a shared ranking would be meaningless
// — those stay as two charts side by side.
//
// Every series sits on one x axis measured in hours since midnight of the
// window's first day (7 days = 0..168, day d starting at d*24).
//
// Price and MCPC series are drawn as STEP lines, because that is what the
// market actually is: a day-ahead clearing price holds flat for its whole hour,
// a real-time price holds flat for its 15-minute interval. Interpolating a
// slope between them would draw a price that never existed. Each (x, y) is the
// LEFT edge of a block `step` hours wide; a run of blocks is one path, and a
// missing interval breaks the path rather than being bridged.
//
// All charts are hand-drawn inline SVG (the framework loads no chart library),
// sized to their measured container so every chart is the same pixel height
// whether it spans the page or sits two-to-a-row.
const SI_ENDPOINT = "/Power.Talks/html/api/stats_dashboard.php";
const SI_BUILDER = "/Power.Talks/html/api/chart_builder.php";
const SI_TOPICS  = "/Power.Talks/html/api/chart_topics.json";
const SI_COL = { dam: "var(--si-dam)", sced: "var(--si-rtm)", forecast: "var(--ink)" };
const SI_H = 300;            // one chart height, in px — shared by every plot

// Palette for a GENERATED chart, which may hold up to eight arbitrary series.
// Deliberately not the dashboard's green/red: that pair *means* day-ahead vs
// real-time, and reusing it for "North zone vs South zone" would make the one
// colour convention on the page stop meaning anything. Okabe-Ito-derived, with
// green and red held back so they stay the dashboard's.
const SI_SERIES = [1, 2, 3, 4, 5, 6, 7, 8].map(i => "var(--si-s" + i + ")");
// How many values of one class column may be charted at once. Picks are what
// draw the series now, so this is a readability limit, not a safety one: five
// step lines over a week can still be told apart, and the endpoint's own
// SERIES_CAP (8, shared with the measures) remains the backstop.
const SI_PICK_CAP = 5;

function siFmt(v) {
  if (v == null || isNaN(v)) return "";
  const a = Math.abs(v);
  if (a >= 1e6) return (v / 1e6).toFixed(2) + "M";
  if (a >= 1e3) return (v / 1e3).toFixed(a >= 1e4 ? 0 : 1) + "k";
  if (a >= 100) return v.toFixed(0);
  return v.toFixed(a < 10 ? 1 : 0);
}

// siFmt rounds anything under ten to a single decimal, which erases a price
// CORRECTION: most of them are a cent, and five ticks all reading "0.0" is an
// axis with no information on it. These two keep the digits that carry it.
function siNum(v) {
  if (v == null || isNaN(v)) return "";
  const a = Math.abs(v);
  if (a >= 1e4) return siFmt(v);
  if (a === 0) return "0";
  return v.toFixed(a >= 10 ? 2 : a >= 0.1 ? 2 : a >= 0.01 ? 3 : 4);
}

// One decimal count for every tick on an axis, chosen from the range it spans,
// so the ticks line up as a column of numbers rather than a ragged mix.
function siTickFmt(lo, hi) {
  const span = Math.abs(hi - lo);
  if (!isFinite(span) || span === 0) return siNum;
  const dp = span >= 100 ? 0 : span >= 10 ? 1 : span >= 1 ? 2 : span >= 0.1 ? 3 : 4;
  return v => (v == null || isNaN(v)) ? ""
            : (Math.abs(v) >= 1e4 ? siFmt(v) : v.toFixed(dp));
}

// 'YYYY-MM-DD' -> 'Mon 11/15', for the per-day x-axis labels.
function siDayLabel(iso) {
  if (!iso) return "";
  const p = String(iso).split("-");
  if (p.length !== 3) return String(iso);
  const dt = new Date(+p[0], +p[1] - 1, +p[2]);
  const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][dt.getDay()] || "";
  return wd + " " + (+p[1]) + "/" + (+p[2]);
}

// Min/max across every finite y in a set of series — used to give a row of
// sub-plots one shared scale so their heights mean the same thing.
function siDomain(seriesList) {
  let mn = Infinity, mx = -Infinity;
  seriesList.forEach(s => (s && s.y ? s.y : []).forEach(v => {
    if (v == null || isNaN(v)) return;
    if (v < mn) mn = v;
    if (v > mx) mx = v;
  }));
  return mn === Infinity ? null : [mn, mx];
}

// Width of an element, tracked so an SVG can use a 1:1 px viewBox and hold an
// exact pixel height at any column width.
function siUseWidth() {
  const ref = React.useRef(null);
  const [w, setW] = React.useState(0);
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setW(el.clientWidth || 0);
    read();
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(read);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", read);
    return () => window.removeEventListener("resize", read);
  }, []);
  return [ref, w];
}

// Shared chrome for a time-series plot over the window: y gridlines + labels,
// one labelled band per day, and dashed separators on the day boundaries.
// Which Time-period chips a table offers. The endpoint publishes max_days from
// window_ceiling(), and the chips never offer a span it would clamp -- a chip
// reading "3 years" that silently returns 92 days is worse than no chip.
//
// An event-driven report (a price correction posts a handful of times a year)
// gets the long ladder INSTEAD of the short one, not alongside it: 24 hours of
// a report that fires six times a year is an empty chart every time.
const SI_PRESETS_SHORT = [["Last 24 h", 1], ["7 days", 7], ["30 days", 30]];
const SI_PRESETS_LONG  = [["Quarter", 92], ["Half year", 183],
                          ["Year", 365], ["3 years", 1095]];

function siPresets(tbl) {
  const cap = Number((tbl || {}).max_days || 92);
  const ladder = cap >= 1096 ? SI_PRESETS_LONG : SI_PRESETS_SHORT;
  return ladder.filter(([, v]) => v <= cap).concat([["Custom", "custom"]]);
}

function siDefaultPreset(tbl) {
  return Number((tbl || {}).max_days || 92) >= 1096 ? 365 : 7;
}

const SI_MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
                "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// Where the marks go on a long axis, and what is written under them.
//
// SIFrame's own default is a gridline and a label per DAY, which is right for
// the 24-hour and 7-day windows the dashboard draws and absurd for the windows
// a correction chart needs: a quarter is 92 labels and the three-year preset is
// 1,096 of them on about 900 pixels. So the endpoint names the unit the axis is
// in — weeks up to half a year, months beyond — and this lands the marks on the
// real calendar boundaries rather than every nth day from the left edge, which
// is the difference between "Jan, Feb, Mar" and "Jan 3, Feb 2, Mar 4".
function siXMarks(days, unit) {
  if (!unit || !(days || []).length) return null;
  const n = days.length;
  const at = [];
  for (let i = 0; i < n; i++) {
    const d = new Date(days[i] + "T00:00:00");
    // The first mark is the window's own start, which is usually mid-week or
    // mid-month: a short first bucket is what the window actually holds.
    if (i === 0 || (unit === "month" ? d.getDate() === 1 : d.getDay() === 1)) {
      at.push({ i: i, d: d });
    }
  }
  if (!at.length) return null;
  return at.map((m, k) => ({
    i: m.i,
    span: (k + 1 < at.length ? at[k + 1].i : n) - m.i,
    // No rule above the first mark: that line is the axis itself.
    edge: k > 0,
    label: unit === "month"
      ? SI_MON[m.d.getMonth()]
        + (k === 0 || m.d.getMonth() === 0 ? " '" + String(m.d.getFullYear()).slice(2) : "")
      : SI_MON[m.d.getMonth()] + " " + m.d.getDate(),
  }));
}

function SIFrame({ W, H, days, padL, sy, yticks, fmt, xticks, children }) {
  const x0 = padL, x1 = W - 12, y0 = 12, y1 = H - 26;
  const n = Math.max(1, (days || []).length);
  const band = (x1 - x0) / n;
  const every = band < 40 ? 2 : 1;          // label every other day when tight
  // Every existing caller wants siFmt; only the box plot, whose axis can span
  // a single cent, asks for something finer.
  const tick = fmt || siFmt;
  // Calendar marks, where the chart asked for them. Labels are thinned to
  // whatever fits; the rules all stay, because a dropped rule loses a boundary
  // while a dropped label only loses its name.
  const marks = (xticks && xticks.length) ? xticks : null;
  const mEvery = marks
    ? Math.max(1, Math.ceil(44 / Math.max(1, band * (n / marks.length))))
    : 1;
  return (
    <React.Fragment>
      {yticks.map((t, k) => (
        <g key={"y" + k}>
          <line x1={x0} x2={x1} y1={sy(t)} y2={sy(t)} className="si-gl" />
          <text x={x0 - 6} y={sy(t) + 3} className="si-tick" textAnchor="end">{tick(t)}</text>
        </g>
      ))}
      {marks
        ? marks.map((m, i) => (
            <g key={"m" + i}>
              {m.edge && <line x1={x0 + band * m.i} x2={x0 + band * m.i}
                               y1={y0} y2={y1} className="si-day" />}
              {i % mEvery === 0 && (
                <text x={x0 + band * (m.i + m.span / 2)} y={H - 8}
                      className="si-tick" textAnchor="middle">{m.label}</text>
              )}
            </g>
          ))
        : (days || []).map((d, i) => (
            <g key={"d" + i}>
              {i > 0 && <line x1={x0 + band * i} x2={x0 + band * i} y1={y0} y2={y1} className="si-day" />}
              {i % every === 0 && (
                <text x={x0 + band * (i + 0.5)} y={H - 8} className="si-tick" textAnchor="middle">
                  {band < 54 ? siDayLabel(d).split(" ")[1] : siDayLabel(d)}
                </text>
              )}
            </g>
          ))}
      {children}
    </React.Fragment>
  );
}

// The span a chart ACTUALLY covers, read from the points it drew rather than
// from the window that was asked for. The two differ often enough to matter:
// GEN-55 publishes a day's actuals the next morning, and a partial RTM feed
// stops short of the window's end. A badge over the section header could only
// ever state the request.
function siCovered(series, days) {
  let lo = null, hi = null;
  (series || []).forEach(s => (s.x || []).forEach((x, i) => {
    const y = (s.y || [])[i];
    if (y == null || isNaN(y)) return;
    if (lo === null || x < lo) lo = x;
    if (hi === null || x > hi) hi = x;
  }));
  if (lo === null || !(days || []).length) return null;
  const last = days.length - 1;
  const a = Math.max(0, Math.min(last, Math.floor(lo / 24)));
  const b = Math.max(0, Math.min(last, Math.floor(hi / 24)));
  return { from: days[a], to: days[b], days: b - a + 1 };
}

// One chart's own time range, as the opening of its subtitle. Every card says
// it the same way -- dashboard and generated alike -- so a reader compares the
// same words in the same place rather than a badge here and a sentence there.
function siRangeText(range) {
  if (!range || !range.from) return "";
  return (range.from === range.to ? range.from : range.from + " → " + range.to)
       + " · " + (range.days === 1 ? "1 day" : range.days + " days");
}

// Step-line chart over the window.
//   series = [{ x:[], y:[], step, color, width?, dash? }]
// `step` is the block width in hours (1 = hourly, 0.25 = 15-minute). With
// step omitted the series is drawn as a plain polyline.
// `domain` forces an explicit [min, max] y range (before padding) so a row of
// sub-plots can share one scale.
function SIXY({ series, days, hours, height, yLabel, domain }) {
  const [ref, cw] = siUseWidth();
  const H = height || SI_H;
  const W = cw > 0 ? cw : 920;              // 1:1 with the box, so H is exact
  // The y label is rotated into the vertical, so it gets its own narrow column
  // to the LEFT of the tick numbers. Without widening the pad it would sit on
  // top of them: the ticks are drawn right-aligned at x0 - 6 and a four-digit
  // price already reaches back to about x0 - 32.
  const labW = yLabel ? 14 : 0;
  const padL = labW + Math.max(34, Math.min(52, W * 0.16));
  const x0 = padL, x1 = W - 12, y0 = 12, y1 = H - 26;

  const ys = [].concat(...series.map(s => s.y)).filter(v => v != null && !isNaN(v));
  const xMax = hours || 24;
  const sx = v => x0 + (v / xMax) * (x1 - x0);

  let body = null, yticks = [], sy = () => y1;
  const haveScale = domain || ys.length;
  if (haveScale) {
    let mn, mx;
    if (domain) { mn = domain[0]; mx = domain[1]; }
    else { mn = Math.min(...ys); mx = Math.max(...ys); }
    if (mn === mx) { mn -= 1; mx += 1; }
    const pd = (mx - mn) * 0.08; mn -= pd; mx += pd;
    sy = v => y1 - ((v - mn) / (mx - mn)) * (y1 - y0);
    yticks = [0, 1, 2, 3, 4].map(k => mn + (k / 4) * (mx - mn));

    // One subpath per unbroken run of intervals: rise to the level, run flat
    // across the interval, and start over wherever an interval is missing.
    const stepPath = (s) => {
      const w = s.step;
      const pts = s.x.map((x, i) => [x, s.y[i]])
        .filter(p => p[1] != null && !isNaN(p[1]))
        .sort((a, b) => a[0] - b[0]);
      let d = "", right = null;
      pts.forEach(([x, y]) => {
        const xl = sx(x), xr = sx(x + w), yy = sy(y);
        const joins = right !== null && Math.abs(x - right) <= w * 1e-3;
        d += (joins ? "L" : "M") + xl.toFixed(1) + " " + yy.toFixed(1);
        d += "L" + xr.toFixed(1) + " " + yy.toFixed(1);
        right = x + w;
      });
      return d;
    };
    const linePath = (s) => {
      let d = "", pen = false;
      s.x.forEach((x, i) => {
        const y = s.y[i];
        if (y == null || isNaN(y)) { pen = false; return; }
        d += (pen ? "L" : "M") + sx(x).toFixed(1) + " " + sy(y).toFixed(1);
        pen = true;
      });
      return d;
    };

    body = series.map((s, si) => (
      <path key={si} d={s.step ? stepPath(s) : linePath(s)} fill="none"
            stroke={s.color} strokeWidth={s.width || 1.6}
            strokeDasharray={s.dash || ""} strokeLinejoin="miter" strokeLinecap="butt" />
    ));
  }

  return (
    <div ref={ref} className="si-plot">
      {!haveScale
        ? <div className="si-empty" style={{ height: H - 40 }}>No data in this window.</div>
        : <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} className="si-svg">
            {/* Rotated anticlockwise and centred on the plot's vertical midpoint,
                so the label reads bottom-to-top against the axis it describes
                instead of floating above the first tick. */}
            {yLabel && (
              <text className="si-ylab"
                    x={labW / 2} y={(y0 + y1) / 2}
                    textAnchor="middle" dominantBaseline="middle"
                    transform={`rotate(-90 ${labW / 2} ${(y0 + y1) / 2})`}>{yLabel}</text>
            )}
            <SIFrame W={W} H={H} days={days} padL={padL} sy={sy} yticks={yticks}>{body}</SIFrame>
          </svg>}
    </div>
  );
}

// Stacked bars over the same x axis as SIXY: one bar per interval, divided
// between the series. Reads the composition of a total, which overlaid lines
// cannot show -- and unlike the lines it is only honest when the parts belong to
// one whole, so the card says what is stacked.
//
// Negative values stack DOWNWARD from zero rather than cancelling positives in
// the same column: ERCOT prices go negative, and a bar that silently nets +40
// against -40 into nothing would be a lie about a busy interval.
function SIStack({ series, days, hours, height, yLabel, minBarPx }) {
  const [ref, cw] = siUseWidth();
  const H = height || SI_H;
  const W = cw > 0 ? cw : 920;
  const labW = yLabel ? 14 : 0;
  const padL = labW + Math.max(34, Math.min(52, W * 0.16));
  const x0 = padL, x1 = W - 12, y0 = 12, y1 = H - 26;
  const xMax = hours || 24;
  const sx = v => x0 + (v / xMax) * (x1 - x0);
  const key = v => Math.round(v * 1000);

  // The series need not share an x grid -- a gap in one is simply absent -- so
  // index each by position and walk the union.
  const step = series.length ? (series[0].step || 1) : 1;
  const at = series.map(s => {
    const m = new Map();
    (s.x || []).forEach((x, i) => m.set(key(x), s.y[i]));
    return m;
  });
  const xs = [];
  const seen = new Set();
  series.forEach(s => (s.x || []).forEach(x => {
    if (!seen.has(key(x))) { seen.add(key(x)); xs.push(x); }
  }));
  xs.sort((a, b) => a - b);

  let top = 0, bot = 0;
  const cols = xs.map(x => {
    const k = key(x);
    let up = 0, dn = 0;
    const segs = [];
    series.forEach((s, si) => {
      const v = at[si].get(k);
      if (v == null || isNaN(v) || v === 0) return;
      if (v >= 0) { segs.push({ lo: up, hi: up + v, color: s.color }); up += v; }
      else        { segs.push({ lo: dn + v, hi: dn, color: s.color }); dn += v; }
    });
    if (up > top) top = up;
    if (dn < bot) bot = dn;
    return { x, segs };
  });

  const any = cols.some(c => c.segs.length);
  if (!any) {
    return <div ref={ref} className="si-plot">
      <div className="si-empty" style={{ height: H - 40 }}>No data in this window.</div>
    </div>;
  }
  if (top === bot) top = bot + 1;
  const pad = (top - bot) * 0.08;
  const mn = bot - (bot < 0 ? pad : 0), mx = top + pad;
  const sy = v => y1 - ((v - mn) / (mx - mn)) * (y1 - y0);
  const yticks = [0, 1, 2, 3, 4].map(k => mn + (k / 4) * (mx - mn));
  // Hairline gap between columns, but never so wide that a dense window
  // dissolves into whitespace.
  //
  // `minBarPx` is for the frequency charts. At the three-year preset a day is
  // eight tenths of a pixel wide, so a lone correction that DID happen would
  // be drawn to scale as very nearly nothing. (At a year it is 2.3px, and the
  // floor barely bites — which is the point: it only acts where it is needed.)
  const bw = Math.max(minBarPx || 0.6, sx(step) - sx(0));
  const gap = bw > 3 ? 0.75 : 0;

  return (
    <div ref={ref} className="si-plot">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} className="si-svg">
        {yLabel && (
          <text className="si-ylab" x={labW / 2} y={(y0 + y1) / 2}
                textAnchor="middle" dominantBaseline="middle"
                transform={`rotate(-90 ${labW / 2} ${(y0 + y1) / 2})`}>{yLabel}</text>
        )}
        <SIFrame W={W} H={H} days={days} padL={padL} sy={sy} yticks={yticks}>
          {cols.map((c, ci) => (
            <g key={ci}>
              {c.segs.map((g, gi) => (
                <rect key={gi} x={sx(c.x) + gap / 2} width={Math.max(0.6, bw - gap)}
                      y={sy(g.hi)} height={Math.max(0.4, sy(g.lo) - sy(g.hi))}
                      fill={g.color} />
              ))}
            </g>
          ))}
          {bot < 0 && <line x1={x0} x2={x1} y1={sy(0)} y2={sy(0)} className="si-zero" />}
        </SIFrame>
      </svg>
    </div>
  );
}

// Scatter over the window: one dot per published interval, nothing drawn
// between them.
//
// A correction frequency is a count taken over the DELIVERY unit -- the hour a
// day-ahead price belongs to, the 15-minute interval a real-time one does --
// and between two of those nothing happened. A step line would draw a value
// holding flat across the weeks in which nothing was corrected, and a bar would
// be a third of a pixel at the three-year preset. A dot is the one mark that
// claims only what the data says: there was a correction here, and it was this
// big a one.
function SIDots({ series, days, hours, height, yLabel, xticks }) {
  const [ref, cw] = siUseWidth();
  const H = height || SI_H;
  const W = cw > 0 ? cw : 920;
  const labW = yLabel ? 14 : 0;
  const padL = labW + Math.max(34, Math.min(52, W * 0.16));
  const x0 = padL, x1 = W - 12, y0 = 12, y1 = H - 26;
  const xMax = hours || 24;
  const sx = v => x0 + (v / xMax) * (x1 - x0);

  const pts = [];
  (series || []).forEach((sr, si) => (sr.x || []).forEach((x, i) => {
    const y = (sr.y || [])[i];
    if (y == null || isNaN(y)) return;
    pts.push({ x: x, y: y, c: sr.color || SI_SERIES[si % SI_SERIES.length] });
  }));
  if (!pts.length) {
    return <div ref={ref} className="si-plot">
      <div className="si-empty" style={{ height: H - 40 }}>No data in this window.</div>
    </div>;
  }
  const ys = pts.map(p => p.y);
  // A count is read against zero. An axis that began at the smallest count
  // would put three corrections and a hundred and eighty on the same footing.
  let mn = Math.min(0, Math.min.apply(null, ys));
  let mx = Math.max.apply(null, ys);
  if (mn === mx) mx = mn + 1;
  mx += (mx - mn) * 0.08;
  const sy = v => y1 - ((v - mn) / (mx - mn)) * (y1 - y0);
  const yticks = [0, 1, 2, 3, 4].map(k => mn + (k / 4) * (mx - mn));
  // A count has no fractions, so neither does its axis: siTickFmt reads the
  // span and would give a 43-correction range one decimal place, printing the
  // bottom tick as "0.0" — a tenth of a correction, which does not exist.
  const whole = ys.every(y => y === Math.round(y));
  const tfmt = whole && (mx - mn) >= 4 ? (v => String(Math.round(v)))
                                       : siTickFmt(mn, mx);
  // One event is one day of corrected hours, which on a year-long axis is a
  // couple of pixels of x: the dots in it overlap however small they are, so
  // they are drawn semi-transparent and a cluster reads as a darker column.
  const r = pts.length > 400 ? 1.8 : pts.length > 120 ? 2.4 : 3.2;

  return (
    <div ref={ref} className="si-plot">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} className="si-svg">
        {yLabel && (
          <text className="si-ylab" x={labW / 2} y={(y0 + y1) / 2}
                textAnchor="middle" dominantBaseline="middle"
                transform={`rotate(-90 ${labW / 2} ${(y0 + y1) / 2})`}>{yLabel}</text>
        )}
        <SIFrame W={W} H={H} days={days} padL={padL} sy={sy} yticks={yticks}
                 fmt={tfmt} xticks={xticks}>
          {pts.map((p, i) => (
            <circle key={i} cx={sx(p.x)} cy={sy(p.y)} r={r}
                    fill={p.c} fillOpacity="0.55" stroke={p.c} strokeWidth="0.7" />
          ))}
        </SIFrame>
      </svg>
    </div>
  );
}

// What one dot is. Said on the card because "frequency" has two readings on
// this data that differ by an order of magnitude -- one event is 13,344 rows
// and 1,115 corrections -- and the chart only draws one of them.
function siDotsNote(d) {
  const u = (d || {}).unit;
  if (!u) return "";
  const pts = (d.series || []).reduce((a, sr) => a + (sr.x || []).length, 0);
  if (!pts) return "";
  const ys = [];
  (d.series || []).forEach(sr => (sr.y || []).forEach(y => { if (y != null) ys.push(y); }));
  return "One dot per " + u + " that carried a correction, and its height is how "
       + "many different corrections that " + u + " held — each counted once, "
       + "however many settlement points it was published for. "
       + siFmt(pts) + " " + u + (pts === 1 ? "" : "s") + " in this window"
       + (ys.length ? ", holding " + Math.min.apply(null, ys) + " to "
                      + Math.max.apply(null, ys) + " corrections each" : "") + ".";
}

// Box plot over the same x axis as SIXY and SIStack: one box per interval,
// showing where that interval's values actually SAT rather than one statistic
// of them. With several values picked from a class column the boxes sit side
// by side inside the interval, one per value.
//
// A box is a GLYPH, not an interval. Its width carries no information, so it
// takes a readable minimum and is centred on its interval rather than being
// drawn to scale: at the three-year preset an interval is 0.8px wide, and five
// quartiles cannot be read off that.
//
// The quartiles and the Tukey whiskers are computed server-side (chart_builder
// .php, form=box); this only draws them. Whiskers reach the furthest value
// within 1.5 box-heights and everything past them is a dot, because ERCOT's
// corrections are mostly a cent and occasionally ten dollars -- a min-to-max
// whisker would flatten every box onto its own median line.
function SIBox({ boxes, days, hours, step, height, yLabel, names, colors, xticks }) {
  const [ref, cw] = siUseWidth();
  const H = height || SI_H;
  const W = cw > 0 ? cw : 920;
  const labW = yLabel ? 14 : 0;
  const padL = labW + Math.max(34, Math.min(52, W * 0.16));
  const x0 = padL, x1 = W - 12, y0 = 12, y1 = H - 26;
  const xMax = hours || 24;
  const sx = v => x0 + (v / xMax) * (x1 - x0);

  const bs = (boxes || []).filter(b => b && b.n > 0);
  const vals = [];
  bs.forEach(b => {
    [b.lo, b.hi, b.q1, b.q3, b.med].forEach(v => vals.push(v));
    (b.out || []).forEach(v => vals.push(v));
  });
  const ok = vals.filter(v => v != null && !isNaN(v));

  const keys = (names && names.length) ? names : [""];
  const slot = (sx(step || 24) - sx(0)) / keys.length;
  // Wide enough to read as a box, narrow enough that two in one interval stay
  // two. Below about five pixels a box reads as a line, which is the honest
  // picture of a window longer than the detail asked of it.
  const bw = Math.max(5, Math.min(26, slot * 0.72));

  let sy = () => y1, yticks = [], fmt = siNum;
  if (ok.length) {
    let mn = Math.min(...ok), mx = Math.max(...ok);
    if (mn === mx) { mn -= 1; mx += 1; }
    const pd = (mx - mn) * 0.08; mn -= pd; mx += pd;
    sy = v => y1 - ((v - mn) / (mx - mn)) * (y1 - y0);
    yticks = [0, 1, 2, 3, 4].map(k => mn + (k / 4) * (mx - mn));
    fmt = siTickFmt(mn, mx);
  }

  return (
    <div ref={ref} className="si-plot">
      {!ok.length
        ? <div className="si-empty" style={{ height: H - 40 }}>No data in this window.</div>
        : <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} className="si-svg">
            {yLabel && (
              <text className="si-ylab" x={labW / 2} y={(y0 + y1) / 2}
                    textAnchor="middle" dominantBaseline="middle"
                    transform={`rotate(-90 ${labW / 2} ${(y0 + y1) / 2})`}>{yLabel}</text>
            )}
            <SIFrame W={W} H={H} days={days} padL={padL} sy={sy} yticks={yticks} fmt={fmt}
                     xticks={xticks}>
              {/* A correction axis straddles zero -- half the corrections are
                  downward -- and which side of it a box sits on is the point. */}
              {yticks.length > 0 && yticks[0] < 0 && yticks[yticks.length - 1] > 0 &&
                <line x1={x0} x2={x1} y1={sy(0)} y2={sy(0)} className="si-zero" />}
              {bs.map((b, bi) => {
                const ki = Math.max(0, keys.indexOf(b.k || ""));
                const c = (colors || [])[ki] || SI_SERIES[0];
                // A week and a month are not a fixed number of hours, and the
                // first and last bucket of a window are usually cut short by
                // it, so the endpoint sends the centre it wants (`xc`).
                // Without one the glyph is centred on its own interval, as
                // every chart before these two did.
                const cx = (b.xc != null ? sx(b.xc) - (slot * keys.length) / 2 : sx(b.x))
                         + slot * (ki + 0.5);
                const L = cx - bw / 2, cap = bw * 0.5;
                const top = sy(b.q3), bot = sy(b.q1);
                return (
                  <g key={bi}>
                    <line x1={cx} x2={cx} y1={sy(b.hi)} y2={sy(b.lo)}
                          stroke={c} strokeWidth="1" opacity="0.7" />
                    <line x1={cx - cap / 2} x2={cx + cap / 2} y1={sy(b.hi)} y2={sy(b.hi)}
                          stroke={c} strokeWidth="1" opacity="0.7" />
                    <line x1={cx - cap / 2} x2={cx + cap / 2} y1={sy(b.lo)} y2={sy(b.lo)}
                          stroke={c} strokeWidth="1" opacity="0.7" />
                    <rect x={L} y={top} width={bw} height={Math.max(1, bot - top)}
                          fill={c} fillOpacity="0.26" stroke={c} strokeWidth="1" />
                    <line x1={L} x2={L + bw} y1={sy(b.med)} y2={sy(b.med)}
                          stroke={c} strokeWidth="1.8" />
                    {(b.out || []).map((v, oi) => (
                      <circle key={oi} cx={cx} cy={sy(v)} r={Math.min(1.6, bw / 3)}
                              fill={c} opacity="0.4" />
                    ))}
                  </g>
                );
              })}
            </SIFrame>
          </svg>}
    </div>
  );
}

// How to read the box plot above, and what it covers. Spelled out on the card
// because quartiles and Tukey whiskers are a convention rather than a
// self-evident drawing: without it a reader cannot tell whether the heavy line
// is a median or a mean, and those differ by a lot on this data.
function siBoxNote(d) {
  const bs = ((d || {}).boxes || []).filter(b => b && b.n > 0);
  if (!bs.length) return "";
  const n = bs.reduce((a, b) => a + b.n, 0);
  const out = bs.reduce((a, b) => a + (b.out_total || 0), 0);
  const drawn = Math.max(...bs.map(b => (b.out || []).length));
  const thinned = bs.some(b => (b.out || []).length < (b.out_total || 0));
  const lo = Math.min(...bs.map(b => b.min));
  const hi = Math.max(...bs.map(b => b.max));
  // On a correction report the values boxed are the DISTINCT corrections, one
  // per delivery unit -- not the rows, of which there is one per settlement
  // point. The two give different medians, so the note has to say which.
  const dist = !!(d || {}).distinct;
  const noun = dist ? "distinct correction" : "value";
  return "The box spans the middle half of the " + noun + "s (25th to 75th percentile), "
       + "the heavy line is the median, and each whisker reaches the furthest value "
       + "within 1.5 box-heights; the dots beyond are the rest. "
       + (dist ? "Each correction counts once per " + ((d || {}).unit || "interval")
                 + ", however many settlement points it was published for. " : "")
       + siFmt(n) + " " + noun + (n === 1 ? "" : "s") + " in "
       + bs.length + " box" + (bs.length === 1 ? "" : "es") + ", spanning "
       + siNum(lo) + " to " + siNum(hi)
       + (out ? ", " + siFmt(out) + " outside the whiskers" : "")
       + (thinned ? " (thinned to " + drawn + " dots a box)" : "") + ".";
}

// Single-series horizontal bars (a congestion top-N list).
function SIHBar({ rows, color, empty }) {
  const [ref, cw] = siUseWidth();          // before any early return — hook order
  const rowH = 22, padT = 4, padR = 64;
  const W = cw > 0 ? cw : 760;
  const padL = Math.max(120, Math.min(240, W * 0.22));
  if (!rows.length) return <div ref={ref} className="si-empty">{empty || "No data."}</div>;
  const H = padT + rows.length * rowH + 4;
  const mx = Math.max(1, ...rows.map(r => r.value).filter(v => v != null && !isNaN(v)));
  const x0 = padL, x1 = W - padR, sx = v => x0 + (v / mx) * (x1 - x0), bh = rowH * 0.6;
  return (
    <div ref={ref} className="si-plot">
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} className="si-hsvg">
      {rows.map((r, ri) => {
        const cy = padT + ri * rowH + rowH / 2, v = r.value || 0, w = Math.max(0, sx(v) - x0);
        return <g key={ri}>
          <text x={x0 - 8} y={cy + 3} className="si-hlabel" textAnchor="end">{r.label}</text>
          <rect x={x0} y={cy - bh / 2} width={w} height={bh} fill={color} rx="1.5" />
          <text x={x0 + w + 4} y={cy + 3} className="si-hval">{siFmt(v)}</text>
        </g>;
      })}
    </svg>
    </div>
  );
}

function SILegend({ items }) {
  return (
    <div className="si-legend">
      {items.map((it, i) => (
        <span key={i} className="si-lg">
          <span className="si-sw" style={{ background: it.color, opacity: it.dash ? 0.6 : 1 }} />{it.name}
        </span>
      ))}
    </div>
  );
}

// Query string for a generated chart. `pick` is one entry per class column
// the user restricted, sent as pick[col][]= so PHP reads it as an array.
function siQuery(spec) {
  const q = ["op=data", "topic=" + encodeURIComponent(spec.topic)];
  ["table", "split", "agg", "form", "bucket", "from", "to"].forEach(k => {
    if (spec[k]) q.push(k + "=" + encodeURIComponent(spec[k]));
  });
  // One chart may overlay several measures, so they go as repeated measure[]
  // params. A spec written before that (or by hand) carries a scalar `measure`;
  // the endpoint still takes either, but normalise here so one shape reaches it.
  const ms = (spec.measures && spec.measures.length)
    ? spec.measures : (spec.measure ? [spec.measure] : []);
  ms.forEach(m => q.push("measure[]=" + encodeURIComponent(m)));
  Object.keys(spec.pick || {}).forEach(col => {
    (spec.pick[col] || []).forEach(v => {
      q.push("pick[" + encodeURIComponent(col) + "][]=" + encodeURIComponent(v));
    });
  });
  return SI_BUILDER + "?" + q.join("&");
}

// Human sub-line for a generated card: the options ACTUALLY used, which is not
// always what was asked — the endpoint clamps a window it cannot draw.
const SI_AGG_WORD = { avg: "mean", sum: "total", max: "maximum", min: "minimum" };

// Which class column the endpoint will break series on: the one with the most
// values picked. Mirrored here only so the popup can describe itself; the
// endpoint decides for real (see "infer split from picked values").
function siSplitCol(f, tbl) {
  let best = null, n = 1;
  Object.keys(f.pick || {}).forEach(c => {
    const len = (f.pick[c] || []).length;
    if (len > n) { best = c; n = len; }
  });
  return best || ((tbl.classes || [])[0] || {}).col || null;
}

// A measure is either a column of the table or one of the endpoint's derived
// measures — a count of rows, or the size of a correction. `kind` is what both
// ends switch on; see derived_measures() in chart_builder.php.
function siMeasureKind(tbl, col) {
  if (!col) return "value";
  const d = (((tbl || {}).derived) || []).find(x => x.col === col);
  return d ? d.kind : "value";
}

const SI_FORM_LABEL = {
  dots:  "Scatter dots over time",
  tbars: "Bars over time",
  lines: "Step lines over time",
  stack: "Stacked bars over time",
  box:   "Box plot over time",
  bars:  "Ranked bars (top 20)",
};
const SI_FORM_ORDER = ["dots", "tbars", "lines", "stack", "box", "bars"];

// A price-correction table, as the endpoint itself decides it (the
// *original/*corrected suffix rule in chart_builder.php). Its popup is the
// narrow one: two measures, two drawings, and no filters — read the comment on
// `corrections` in profile() for why the rule lives there and not here.
function siRestricted(tbl) {
  return !!((tbl || {}).corrections);
}

// Where each kind of measure starts. Frequency and magnitude are different
// questions with different natural drawings — a count over time is dots (or
// bars, where the table has no scatter form), a spread of values is a box — so
// choosing one moves the chart with it.
function siKindForm(tbl, kind) {
  const have = ((tbl || {}).forms) || [];
  const want = kind === "count" ? ["dots", "tbars", "lines"]
             : kind === "delta" ? ["box"]
             : ["lines", "dots", "bars"];
  for (let i = 0; i < want.length; i++) {
    if (have.indexOf(want[i]) >= 0) return want[i];
  }
  return have[0] || "lines";
}

// Which drawings are OFFERED for what is being charted. A count is one number
// per interval, so there is no distribution to box. A table with no date
// column has no time axis at all and only ranked bars are left.
//
// A correction table always lists both of its drawings and disables the one
// that does not answer the chosen measure (see siFormOk): the pair is the point
// — frequency against magnitude — and a selector whose second entry appears and
// vanishes as the measure changes hides half of what the topic offers.
function siForms(tbl, kind) {
  const have = ((tbl || {}).forms) || [];
  if (siRestricted(tbl)) return SI_FORM_ORDER.filter(id => have.indexOf(id) >= 0);
  return SI_FORM_ORDER.filter(
    id => have.indexOf(id) >= 0 && !(id === "box" && kind === "count"));
}

// Whether a listed drawing can actually be picked. Only ever false on a
// correction table, where the measure decides the drawing outright.
function siFormOk(tbl, kind, id) {
  if (!siRestricted(tbl)) return true;
  return id === siKindForm(tbl, kind);
}

// What the Aggregate selector actually does, in the words of the current form:
// at a coarser granularity it is the statistic per bucket; at the published
// cadence it only matters where several rows share one interval.
function siAggLine(f, tbl) {
  const word = SI_AGG_WORD[f.agg] || f.agg;
  const b = (tbl.buckets || []).find(x => x.id === f.bucket);
  if (f.form === "bars") return "Each bar is the " + word + " over the window.";
  if (f.bucket && f.bucket !== "raw") {
    return "Each point is the " + word + " of that " +
           ((b && b.label) || f.bucket).toLowerCase() + " bucket.";
  }
  return "At the published cadence this only applies where several rows fall in "
       + "one interval — the " + word + " across whatever is not charted separately.";
}

function siSpecLine(d) {
  // The time range leads, and it is the span the chart ACTUALLY covers, not the
  // one requested — a request can overrun either end of a table's history. A
  // range is stated once, at the head of this line, exactly as the dashboard
  // cards state theirs. The source table is not named here; it is one click
  // away under Options, and a topic's own title already says what is charted.
  const win = { from: d.window.from, to: d.window.to, days: d.window.days };
  const r = d.form === "bars" ? win : (siCovered(d.series, d.days) || win);
  const bits = [r.from === r.to ? r.from : r.from + " → " + r.to,
                r.days === 1 ? "1 day" : r.days + " days"];
  // A count and a box take no aggregate, and the endpoint says so by sending
  // `agg: null` — claiming a mean here would describe a statistic that never
  // entered the chart.
  const word = SI_AGG_WORD[d.agg] || d.agg;
  const per = { hour: "hourly", day: "daily",
                week: "weekly", month: "monthly" }[d.bucket] || "daily";
  if (d.bucket && d.bucket !== "raw") {
    bits.push(d.agg ? per + " " + word : per);
  } else if (d.agg && d.agg !== "avg") bits.push(word);
  // A derived measure is not named by the topic's title, and for a correction
  // report "frequency" against "magnitude" is the whole question.
  if (d.measure_label && String(d.measure || "").slice(0, 2) === "__") {
    bits.push(d.measure_label);
  } else if ((d.measures || []).length > 1) bits.push(d.measures.join(" + "));
  if (d.split) bits.push("by " + d.split);
  return bits.join(" · ");
}

// One generated chart. Fetches its own data so a card can be reloaded or
// removed without touching the dashboard beneath it.
function SIGenCard({ spec, onReopen, onRemove }) {
  const [d, setD] = React.useState(null);
  const [state, setState] = React.useState("loading");
  const [err, setErr] = React.useState("");

  React.useEffect(() => {
    let live = true;
    setState("loading");
    fetch(siQuery(spec), { cache: "no-store" })
      .then(r => r.json().then(j => ({ ok: r.ok, j })))
      .then(({ ok, j }) => {
        if (!live) return;
        if (!ok || j.error) { setErr(j.error || "request failed"); setState("error"); }
        else { setD(j); setState("ready"); }
      })
      .catch(e => { if (live) { setErr(String(e)); setState("error"); } });
    return () => { live = false; };
  }, [siQuery(spec)]);

  return (
    <div className="si-gcard">
      <div className="si-ghd">
        <span className="si-gtag">Generated</span>
        <div style={{ minWidth: 0 }}>
          <div className="si-ct">{spec.title}</div>
          <div className="si-cs">{state === "ready" ? siSpecLine(d) : "…"}</div>
        </div>
        <div className="si-gacts">
          <button className="si-gbtn" onClick={onReopen}>Options</button>
          <button className="si-gbtn" onClick={onRemove} aria-label="Remove chart">✕</button>
        </div>
      </div>

      {state === "loading" && <div className="si-empty" style={{ height: 120 }}>Querying…</div>}
      {state === "error" && <div className="si-note">Couldn't build this chart: {err}</div>}

      {state === "ready" && d.form === "bars" && (
        <div className="si-scroll">
          <SIHBar color={SI_SERIES[0]} empty="No rows in this window."
                  rows={(d.bars || []).map(b => ({ label: b.label, value: b.value }))} />
        </div>
      )}

      {state === "ready" && d.form === "dots" && (() => {
        const series = (d.series || []).map((sr, i) => ({
          ...sr, color: SI_SERIES[i % SI_SERIES.length],
        }));
        const note = siDotsNote(d);
        return (
          <React.Fragment>
            {series.length > 1 && <SILegend items={series.map(sr => ({ name: sr.name, color: sr.color }))} />}
            <SIDots days={d.days} hours={d.hours} yLabel={d.y_label} series={series}
                    xticks={siXMarks(d.days, d.xunit)} />
            {note && <div className="si-note">{note}</div>}
          </React.Fragment>
        );
      })()}

      {state === "ready" && d.form === "tbars" && (() => {
        const series = (d.series || []).map((s, i) => ({
          ...s, color: SI_SERIES[i % SI_SERIES.length],
        }));
        return (
          <React.Fragment>
            {series.length > 1 && <SILegend items={series.map(s => ({ name: s.name, color: s.color }))} />}
            {/* Same primitive as `stack`: a stack of one series IS a bar chart.
                The floor under the bar width is what keeps a lone event
                visible on a multi-year axis. */}
            <SIStack days={d.days} hours={d.hours} yLabel={d.y_label}
                     series={series} minBarPx={2.5} />
          </React.Fragment>
        );
      })()}

      {state === "ready" && d.form === "box" && (() => {
        const names = (d.names || []).length ? d.names : [""];
        const colors = names.map((n, i) => SI_SERIES[i % SI_SERIES.length]);
        return (
          <React.Fragment>
            {names.length > 1 && <SILegend items={names.map((n, i) => ({ name: n, color: colors[i] }))} />}
            <SIBox boxes={d.boxes} days={d.days} hours={d.hours} step={d.step}
                   yLabel={d.y_label} names={names} colors={colors}
                   xticks={siXMarks(d.days, d.xunit)} />
            <div className="si-note">{siBoxNote(d)}</div>
          </React.Fragment>
        );
      })()}

      {state === "ready" && d.form === "stack" && (() => {
        const series = (d.series || []).map((s, i) => ({
          ...s, color: SI_SERIES[i % SI_SERIES.length],
        }));
        return (
          <React.Fragment>
            {series.length > 1 && <SILegend items={series.map(s => ({ name: s.name, color: s.color }))} />}
            <SIStack days={d.days} hours={d.hours} yLabel={d.y_label} series={series} />
          </React.Fragment>
        );
      })()}

      {state === "ready" && d.form === "lines" && (() => {
        const series = (d.series || []).map((s, i) => ({
          ...s, color: SI_SERIES[i % SI_SERIES.length], width: 1.5,
        }));
        return (
          <React.Fragment>
            {series.length > 1 && <SILegend items={series.map(s => ({ name: s.name, color: s.color }))} />}
            <SIXY days={d.days} hours={d.hours} yLabel={d.y_label} series={series} />
          </React.Fragment>
        );
      })()}

      {state === "ready" && (d.notes || []).length > 0 && (
        <div className="si-note">{d.notes.join(" ")}</div>
      )}
    </div>
  );
}

// A class column with more values than anyone can scroll (nodal buses,
// resource nodes, station pairs). The field is free text so any exact value
// works, backed by a browsable sample and a debounced server-side search —
// a blank box would make an undiscoverable column effectively unusable.
function SIValueField({ topic, table, col, sample, values, onChange }) {
  const [opts, setOpts] = React.useState(sample || []);
  const [busy, setBusy] = React.useState(false);
  const [q, setQ] = React.useState("");
  const listId = "sivals-" + col.replace(/[^a-z0-9]/gi, "");
  const chosen = values || [];
  const full = chosen.length >= SI_PICK_CAP;

  React.useEffect(() => {
    // No search once the cap is reached: the box is disabled, so a result could
    // not be used, and leaving a request in flight strands "searching…" in the
    // hint with nothing ever arriving to clear it.
    if (full || q.trim().length < 2) { setOpts(sample || []); setBusy(false); return; }
    let live = true;
    setBusy(true);
    const t = setTimeout(() => {
      const u = SI_BUILDER + "?op=values&topic=" + encodeURIComponent(topic)
              + "&table=" + encodeURIComponent(table || "")
              + "&col=" + encodeURIComponent(col) + "&q=" + encodeURIComponent(q.trim());
      fetch(u, { cache: "no-store" })
        .then(r => r.json())
        .then(j => { if (live) { setOpts(j.values || []); setBusy(false); } })
        .catch(() => { if (live) setBusy(false); });
    }, 280);
    return () => { live = false; clearTimeout(t); };
  }, [q, full, topic, table, col]);

  const add = v => {
    const t = String(v || "").trim();
    if (!t || full) return;
    if (chosen.indexOf(t) < 0) onChange(chosen.concat([t]));
    setQ("");
  };

  return (
    <React.Fragment>
      {chosen.length > 0 && (
        <div className="si-vchips">
          {chosen.map(v => (
            <span className="si-vchip" key={v}>
              {v}
              <button className="si-vx" aria-label={"Remove " + v}
                      onClick={() => onChange(chosen.filter(x => x !== v))}>×</button>
            </span>
          ))}
          {chosen.length > 1 && (
            <button className="si-vclear" onClick={() => onChange([])}>clear</button>
          )}
        </div>
      )}
      <input className="si-in" type="text" value={full ? "" : q} list={listId}
             disabled={full}
             placeholder={full ? `${SI_PICK_CAP} is the maximum — remove one to add another`
                               : (chosen.length ? "add another…" : "type to search, Enter to add")}
             onChange={e => {
               // Choosing from the datalist arrives as a complete value, so it
               // becomes a chip straight away; anything else is still being typed.
               const v = e.target.value;
               if (opts.indexOf(v) >= 0) add(v); else setQ(v);
             }}
             onKeyDown={e => {
               if (e.key === "Enter") { e.preventDefault(); add(q); }
               else if (e.key === "Backspace" && !q && chosen.length) {
                 onChange(chosen.slice(0, -1));
               }
             }} />
      <datalist id={listId}>
        {opts.filter(v => chosen.indexOf(v) < 0).map(v => <option key={v} value={v} />)}
      </datalist>
      <div className="si-hint">
        {chosen.length}/{SI_PICK_CAP} chosen{busy ? " · searching…" : ""} — more than
        200 distinct values, so type two characters to search, Enter to add. {chosen.length > 1
          ? "Each is drawn as its own line."
          : "Add two or more and each becomes its own line; leave empty to chart them all together."}
      </div>
    </React.Fragment>
  );
}

// The options popup. Every control here is DERIVED from the table's columns
// (chart_builder.php?op=options) — nothing about a topic is hard-coded, which
// is the only way ~70 topics over ~90 differently-normalized ERCOT reports can
// share one dialog.
function SIChartModal({ topic, initial, onClose, onSubmit }) {
  const [opt, setOpt] = React.useState(null);
  const [state, setState] = React.useState("loading");
  const [err, setErr] = React.useState("");
  // `measures` is a list. A card generated before overlay support stored a
  // scalar `measure`, and its Options button must still reopen pre-filled.
  const [f, setF] = React.useState(() => {
    if (!initial) return null;
    // Fold a pre-chips `free` map (comma-separated text) into `pick`, and a
    // pre-overlay scalar `measure` into `measures`, so an older card's Options
    // button still reopens filled in.
    const pick = { ...(initial.pick || {}) };
    Object.keys(initial.free || {}).forEach(col => {
      if (pick[col] && pick[col].length) return;
      const v = String(initial.free[col] || "").split(",").map(x => x.trim()).filter(Boolean);
      if (v.length) pick[col] = v;
    });
    return { ...initial, pick, free: {},
             measures: initial.measures
               || (initial.measure ? [initial.measure] : []) };
  });

  React.useEffect(() => {
    const onKey = e => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  React.useEffect(() => {
    let live = true;
    fetch(SI_BUILDER + "?op=options&topic=" + encodeURIComponent(topic.id), { cache: "no-store" })
      .then(r => r.json().then(j => ({ ok: r.ok, j })))
      .then(({ ok, j }) => {
        if (!live) return;
        if (!ok || j.error) { setErr(j.error || "request failed"); setState("error"); return; }
        setOpt(j);
        if (!initial) {
          const t = (j.tables || [])[0] || {};
          const dm = (j.defaults || {}).measure;
          // The endpoint's defaults are not just a window any more: a
          // correction report opens on its frequency, as bars, bucketed by
          // day. Reading only `measure` from them left the chart it recommends
          // half-applied.
          const df = j.defaults || {};
          setF({
            table: t.table,
            measures: [dm || ((t.measures || []).length ? t.measures[0].col : "")].filter(Boolean),
            agg: df.agg || "avg",
            bucket: df.bucket || "raw",
            form: df.form || (t.date_col ? "lines" : "bars"),
            preset: df.days || siDefaultPreset(t),
            from: "", to: (t.range || {}).max || "", pick: {}, free: {},
          });
        }
        setState("ready");
      })
      .catch(e => { if (live) { setErr(String(e)); setState("error"); } });
    return () => { live = false; };
  }, [topic.id]);

  const tbl = opt && f ? (opt.tables || []).find(t => t.table === f.table) || (opt.tables || [])[0] : null;
  const set = (k, v) => setF(p => ({ ...p, [k]: v }));
  const kind = (tbl && f) ? siMeasureKind(tbl, (f.measures || [])[0]) : "value";
  // The derived entry behind the chosen measure, where there is one: it carries
  // the delivery unit the frequency is counted over, which the hints name.
  const dm = (tbl && f)
    ? (((tbl.derived) || []).find(x => x.col === (f.measures || [])[0]) || {}) : {};
  const narrow = siRestricted(tbl);

  // Choosing frequency or magnitude is choosing a question, and each has a
  // drawing that answers it: a count over time is bars, a spread of values is
  // a box. So the chart follows the measure WHEN THE KIND CHANGES, and holds
  // still when it does not -- switching between two price columns should not
  // throw away the form that was picked for them.
  const pickMeasure = (col) => setF(p => {
    const was = siMeasureKind(tbl, (p.measures || [])[0]);
    const now = siMeasureKind(tbl, col);
    const next = { ...p, measures: col ? [col] : [] };
    if (now !== was) next.form = siKindForm(tbl, now);
    // Whatever the kind, the form has to be one this measure can be drawn as —
    // and on a correction table that is exactly one of them.
    if (siForms(tbl, now).indexOf(next.form) < 0 || !siFormOk(tbl, now, next.form)) {
      next.form = siKindForm(tbl, now);
    }
    return next;
  });

  const submit = () => {
    const pick = { ...(f.pick || {}) };
    // Older form_state kept >200-value columns in a comma-separated `free` map.
    // Fold any of that into `pick` so a card made before this still reopens.
    Object.keys(f.free || {}).forEach(col => {
      if (pick[col] && pick[col].length) return;
      const v = String(f.free[col] || "").split(",").map(x => x.trim()).filter(Boolean);
      if (v.length) pick[col] = v;
    });
    Object.keys(pick).forEach(c => { if (!pick[c] || !pick[c].length) delete pick[c]; });
    // An empty selection would let the endpoint fall back to its own default
    // measure, which is a chart of something the user did not ask for.
    const measures = (f.measures || []).filter(Boolean);
    const spec = {
      topic: topic.id, title: topic.title, table: f.table,
      measures: measures.length ? measures
                : [((tbl.measures || [])[0] || {}).col].filter(Boolean),
      agg: f.agg, bucket: f.bucket, form: f.form, pick,
      form_state: f,
    };
    if (f.preset === "custom") { spec.from = f.from; spec.to = f.to; }
    else { spec.to = f.to; spec.from = ""; spec.days = f.preset; }
    // days rides along as from/to so the card's URL is self-describing
    if (spec.days && !spec.from && spec.to) {
      const d = new Date(spec.to + "T00:00:00");
      d.setDate(d.getDate() - (spec.days - 1));
      spec.from = d.toISOString().slice(0, 10);
    }
    onSubmit(spec);
  };

  return (
    <div className="si-mask" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="si-modal" role="dialog" aria-label="Chart options">
        <div className="si-mhd">
          <div className="si-mt1">{topic.title}</div>
          <div className="si-mt2">
            {topic.category}{topic.note ? " · " + topic.note : ""}
            {tbl ? " · " + tbl.table : ""}
          </div>
        </div>

        <div className="si-mbody">
          {state === "loading" && <div className="si-empty" style={{ height: 90 }}>Reading the table…</div>}
          {state === "error" && <div className="si-note">Couldn't read this topic's options: {err}</div>}

          {state === "ready" && tbl && f && (
            <React.Fragment>
              {(opt.tables || []).length > 1 && (
                <div className="si-fld">
                  <label className="si-lbl">Source table</label>
                  <select className="si-sel" value={f.table}
                          onChange={e => {
                            const nt = (opt.tables || []).find(x => x.table === e.target.value);
                            setF(p => ({ ...p, table: e.target.value, measures: [], pick: {}, free: {},
                                         // The two tables need not share a ceiling, or a set of
                                         // forms; keeping either would select a chip -- or a chart
                                         // -- that this table does not offer, and a <select> whose
                                         // value matches no <option> renders blank.
                                         preset: siDefaultPreset(nt),
                                         form: siForms(nt, "value").indexOf(p.form) >= 0
                                               ? p.form : (siForms(nt, "value")[0] || p.form) }));
                          }}>
                    {opt.tables.map(t => <option key={t.table} value={t.table}>{t.table}</option>)}
                  </select>
                </div>
              )}

              <div className="si-fld">
                <label className="si-lbl">Time period</label>
                <div className="si-chips">
                  {siPresets(tbl).map(([lb, v]) => (
                    <button key={lb} className={"si-chip " + (f.preset === v ? "is-on" : "")}
                            onClick={() => set("preset", v)}>{lb}</button>
                  ))}
                </div>
                {f.preset === "custom" ? (
                  <div className="si-row" style={{ marginTop: 6 }}>
                    <input className="si-in" type="date" value={f.from}
                           min={(tbl.range || {}).min || ""} max={(tbl.range || {}).max || ""}
                           onChange={e => set("from", e.target.value)} />
                    <input className="si-in" type="date" value={f.to}
                           min={(tbl.range || {}).min || ""} max={(tbl.range || {}).max || ""}
                           onChange={e => set("to", e.target.value)} />
                  </div>
                ) : (
                  <div className="si-row" style={{ marginTop: 6 }}>
                    <input className="si-in" type="date" value={f.to}
                           min={(tbl.range || {}).min || ""} max={(tbl.range || {}).max || ""}
                           onChange={e => set("to", e.target.value)} />
                  </div>
                )}
                <div className="si-hint">
                  Ending on this day. This table holds {(tbl.range || {}).min || "—"} to {(tbl.range || {}).max || "—"}
                  {tbl.freq ? " · published " + tbl.freq.toLowerCase() : ""}.
                  {tbl.rows > 3000000 && (
                    <React.Fragment>
                      {" "}It holds roughly {Math.round(tbl.rows / 1e6)}M rows, so expect
                      10–20 seconds for a week of it; a shorter window or a daily average is faster.
                    </React.Fragment>
                  )}
                </div>
              </div>

              {/* No Granularity on a correction topic. The frequency is counted
                  over the delivery unit the report publishes and the magnitude
                  is boxed per axis mark, so there is no bucket left to choose —
                  a control offering one could only contradict the chart. The
                  span picks the axis unit: weeks up to half a year, months
                  beyond. */}
              {(tbl.buckets || []).length > 1 && f.form !== "bars" && !narrow && (
                <div className="si-fld">
                  <label className="si-lbl">Granularity</label>
                  <select className="si-sel" value={f.bucket} onChange={e => set("bucket", e.target.value)}>
                    {tbl.buckets.map(b => <option key={b.id} value={b.id}>{b.label}</option>)}
                  </select>
                  <div className="si-hint">
                    The time bucket only — <em>Aggregate</em> below decides which
                    statistic each bucket reports.
                  </div>
                </div>
              )}

              {/* No "break series by" selector: choosing several values of a
                  class column is already the request for several lines, and the
                  endpoint infers the split from the picks. */}
              {/* A correction topic shows none of them. Both of its measures
                  count or box the DISTINCT corrections inside a delivery unit,
                  and a settlement point is not what tells one correction from
                  another — filtering to one would answer a different question
                  under the same axis label. `pricecorrectiontime` is the
                  posting clock, while the x axis is the operating day the
                  corrected prices are about. */}
              {(narrow ? [] : (tbl.classes || [])).map(c => (
                <div className="si-fld" key={c.col}>
                  <label className="si-lbl">
                    {c.col}{c.truncated ? "" : " (" + c.distinct + ")"}
                    {((f.pick || {})[c.col] || []).length >= SI_PICK_CAP ? " · max " + SI_PICK_CAP : ""}
                  </label>
                  {c.truncated ? (
                    <SIValueField topic={topic.id} table={f.table} col={c.col}
                      sample={c.sample || []}
                      values={(f.pick || {})[c.col] || []}
                      onChange={v => setF(p => ({ ...p, pick: { ...(p.pick || {}), [c.col]: v } }))} />
                  ) : (
                    <select className="si-sel" multiple size={Math.min(8, Math.max(3, c.values.length))}
                            value={(f.pick || {})[c.col] || []}
                            onChange={e => {
                              // Keep the EARLIEST choices, not the last five the
                              // browser happens to report, so a stray ctrl-click
                              // cannot silently swap out what is already charted.
                              const sel = Array.prototype.slice.call(e.target.selectedOptions).map(o => o.value);
                              const was = (f.pick || {})[c.col] || [];
                              const kept = was.filter(v => sel.indexOf(v) >= 0);
                              const v = kept.concat(sel.filter(x => was.indexOf(x) < 0)).slice(0, SI_PICK_CAP);
                              setF(p => ({ ...p, pick: { ...(p.pick || {}), [c.col]: v } }));
                            }}>
                      {c.values.map(v => <option key={v} value={v}>{v}</option>)}
                    </select>
                  )}
                </div>
              ))}

              <div className="si-row">
                <div className="si-fld">
                  <label className="si-lbl">Measure</label>
                  {/* One measure per chart. The series come from the values
                      picked above, so a chart answers one question about one
                      quantity; `measures` stays a list because that is what the
                      endpoint takes (and still accepts several, by URL).
                      The derived group holds the measures that are in no
                      column: how OFTEN the report published rows, and how BIG
                      the correction in them was. */}
                  <select className="si-sel"
                          value={(f.measures || [])[0] || ""}
                          onChange={e => pickMeasure(e.target.value)}>
                    {narrow
                      /* Frequency or magnitude, and nothing else. Every column
                         on a correction table is a step towards one of the two:
                         the two prices mean something only as a difference, and
                         a count of rows counts settlement points. Offering them
                         gave the reader a chart of the arithmetic rather than of
                         the correction. With two entries left there is nothing
                         for an optgroup to separate, so the labels go too. */
                      ? (tbl.derived || []).map(d => (
                          <option key={d.col} value={d.col}>{d.label}</option>
                        ))
                      : (
                        <React.Fragment>
                          {(tbl.derived || []).length > 0 && (
                            <optgroup label="Frequency and magnitude">
                              {tbl.derived.map(d => (
                                <option key={d.col} value={d.col}>{d.label}</option>
                              ))}
                            </optgroup>
                          )}
                          <optgroup label="Columns">
                            {(tbl.measures || []).map(m => <option key={m.col} value={m.col}>{m.col}</option>)}
                          </optgroup>
                        </React.Fragment>
                      )}
                  </select>
                  <div className="si-hint">
                    {kind === "count" && dm.unit
                      ? "How many DIFFERENT corrections each " + dm.unit + " carried —"
                        + " one correction counts once however many settlement points it was"
                        + " published for, which is why this reads in the hundreds where the raw"
                        + " row count reads in the thousands. The time axis is the operating day"
                        + " the corrected prices are ABOUT, not the day the correction was"
                        + " published: one issued on the 18th for the 16th sits on the 16th."
                      : kind === "count"
                      ? "How many rows the report published in each interval. The time axis"
                        + " is the operating day the rows are ABOUT, not the day they were"
                        + " published — a correction issued on the 18th for the 16th sits on the 16th."
                      : kind === "delta"
                        ? "The size of each correction, corrected minus original, counted once"
                          + " per " + (dm.unit || "interval") + " rather than once per settlement"
                          + " point. Drawn as a box plot: a correction is mostly a cent and"
                          + " occasionally ten dollars, so the spread is the finding and the"
                          + " mean of it is not."
                        : f.form === "bars"
                          ? "Each bar ranks this column."
                          : "The quantity on the y axis. One per chart — several values of a class column above are what give you several lines."}
                  </div>
                </div>
                {/* Nothing is aggregated for a count (one number per interval
                    already) or for a box (the box IS the distribution), so the
                    selector would sit there looking like it did something. */}
                {kind !== "count" && f.form !== "box" && (
                  <div className="si-fld">
                    <label className="si-lbl">Aggregate</label>
                    <select className="si-sel" value={f.agg} onChange={e => set("agg", e.target.value)}>
                      <option value="avg">Average</option>
                      <option value="sum">Sum</option>
                      <option value="max">Maximum</option>
                      <option value="min">Minimum</option>
                    </select>
                    <div className="si-hint">{siAggLine(f, tbl)}</div>
                  </div>
                )}
              </div>

              <div className="si-fld">
                <label className="si-lbl">Chart</label>
                {/* Ranked bars survive only where there is no date column to
                    plot a time axis against — about five of the ~110 sources.
                    Box plots drop out for a count, which has no spread.

                    On a correction topic both entries are always listed and the
                    one that does not answer the chosen measure is disabled, so
                    the two drawings read as the pair they are rather than one
                    of them vanishing whenever the measure changes. */}
                <select className="si-sel" value={f.form} onChange={e => set("form", e.target.value)}>
                  {siForms(tbl, kind).map(id => (
                    <option key={id} value={id} disabled={!siFormOk(tbl, kind, id)}>
                      {SI_FORM_LABEL[id]}
                    </option>
                  ))}
                </select>
                <div className="si-hint">
                  {narrow && (
                    <React.Fragment>
                      The measure decides the drawing: a frequency is one number per{" "}
                      {dm.unit || "interval"} and gets a dot, a magnitude is a spread and gets a
                      box. Switch the measure above to switch the chart.{" "}
                    </React.Fragment>
                  )}
                  {f.form === "dots"
                    ? "One dot per " + (dm.unit || "published interval")
                      + " that carried a correction, at its height on the count. Nothing is drawn"
                      + " between two of them, because nothing happened between them."
                    : f.form === "lines"
                    ? "Each value holds flat across its interval, as the market does; gaps break the line."
                    : f.form === "tbars"
                      ? "One bar per interval, rising from zero. The plain reading of a count: how much there was, when."
                      : f.form === "box"
                        ? (narrow
                            ? "One box per " + (f.preset === 92 || f.preset === 183 ? "week" : "month")
                              + ", matching the marks on the axis: the middle half of that period's"
                              + " corrections, their median, and the outliers beyond the whiskers."
                              + " It has to read every correction in the window, so the span is"
                              + " limited by size rather than by cadence."
                            : "One box per interval: the middle half of that interval's values, its median, and the outliers beyond the whiskers. Reads a distribution, which no single line can — but it has to read every row, so the window is limited by size rather than by cadence.")
                        : f.form === "stack"
                          ? "One bar per interval, divided between the values picked above — read it as a composition, so only stack parts of one whole. Negatives stack below the zero line. Coarser granularity gives wider, more readable bars."
                          : "One bar per " + (siSplitCol(f, tbl) || "class") + ", ranked by the aggregate."}
                </div>
              </div>
            </React.Fragment>
          )}
        </div>

        <div className="si-ft">
          <button className="si-cancel" onClick={onClose}>Cancel</button>
          <button className="si-go"
                  disabled={state !== "ready" || !f || !(f.measures || []).length}
                  onClick={submit}>
            Generate chart
          </button>
        </div>
      </div>
    </div>
  );
}

function StatsIllustratorHome({ chartRequest, onChartRequestDone }) {
  const [data, setData] = React.useState(null);
  const [state, setState] = React.useState("loading");
  const [err, setErr] = React.useState("");

  // Chart builder: a topic clicked in the right panel opens the options
  // popup; each generated chart becomes a card above the standing dashboard.
  const [modal, setModal] = React.useState(null);     // { topic, initial }
  const [gen, setGen] = React.useState([]);           // newest first

  React.useEffect(() => {
    if (!chartRequest || !chartRequest.topic) return;
    setModal({ topic: chartRequest.topic, initial: null });
    if (onChartRequestDone) onChartRequestDone();
  }, [chartRequest]);

  React.useEffect(() => {
    setState("loading");
    fetch(SI_ENDPOINT, { cache: "no-store" })
      .then(r => r.ok ? r.json() : Promise.reject("HTTP " + r.status))
      .then(d => { if (d && d.error) { setErr(d.error); setState("error"); } else { setData(d); setState("ready"); } })
      .catch(e => { setErr(String(e)); setState("error"); });
  }, []);

  const CSS = `
    .si-wrap {
      padding: 4px 2px 24px;
      --si-dam: #3F7A3A;   /* day-ahead — green */
      --si-rtm: #C2362B;   /* real-time — red   */
      --si-s1: #0072B2; --si-s2: #E69F00; --si-s3: #CC79A7; --si-s4: #56B4E9;
      --si-s5: #D55E00; --si-s6: #6D4C9F; --si-s7: #8C6D31; --si-s8: #525252;
    }
    /* The palette's dark mode only restates the accents, so carry these over
       ourselves; both are lifted for contrast against the dark panel. */
    [data-theme="dark"] .si-wrap {
      --si-dam: #6FB167; --si-rtm: #E4685C;
      --si-s1: #4FA8DC; --si-s2: #F0B434; --si-s3: #DE9CC2; --si-s4: #7FC9F0;
      --si-s5: #F07A33; --si-s6: #A98BD6; --si-s7: #C9A24A; --si-s8: #A3A3A3;
    }
    .si-hdr { display: flex; align-items: center; gap: 12px; margin: 4px 0 16px; }
    .si-logo { width: 38px; height: 38px; border-radius: 10px; background: var(--accent-soft);
      color: var(--accent-2); display: grid; place-items: center; flex: 0 0 auto; }
    .si-h1 { font-family: var(--serif); font-size: 26px; color: var(--ink); margin: 0; line-height: 1.1; }
    .si-sub { font-size: 12.5px; color: var(--muted); margin-top: 2px; }
    .si-stack { display: flex; flex-direction: column; gap: 14px; }
    .si-card { border: 1px solid var(--rule); border-radius: 14px; background: var(--panel); padding: 14px 14px 10px; }
    /* Captions are centred on every chart. The generated card's header keeps a
       tag on the left and buttons on the right, so it is a grid with equal side
       columns -- a plain flex row would centre the title between two unequal
       blocks, which is not the middle of the card. */
    .si-ct, .si-cs { text-align: center; }
    .si-ct { font-size: 14px; font-weight: 600; color: var(--ink); }
    .si-cs { font-size: 11.5px; color: var(--muted); margin: 1px 0 6px; }
    .si-plot { width: 100%; }
    .si-svg { display: block; width: 100%; }
    .si-gl { stroke: var(--rule-2); stroke-width: 1; }
    .si-day { stroke: var(--rule-2); stroke-width: 1; stroke-dasharray: 3 3; }
    .si-tick { fill: var(--muted); font-family: var(--mono); font-size: 9.5px; }
    .si-ylab { fill: var(--muted); font-family: var(--mono); font-size: 9.5px; }
    .si-zero { stroke: var(--muted); stroke-width: 0.8; opacity: 0.55; }
    .si-vchips { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 5px; }
    .si-vchip {
      display: inline-flex; align-items: center; gap: 3px;
      padding: 2px 4px 2px 7px; border-radius: 10px;
      border: 1px solid var(--line); background: var(--card);
      font-family: var(--mono); font-size: 10.5px; line-height: 1.5;
    }
    .si-vx {
      border: 0; background: none; cursor: pointer; padding: 0 2px;
      color: var(--muted); font-size: 12px; line-height: 1;
    }
    .si-vx:hover { color: var(--fg); }
    .si-vclear {
      border: 0; background: none; cursor: pointer; padding: 0 4px;
      color: var(--muted); font-size: 10.5px; text-decoration: underline;
    }
    /* Centred: every chart on the page draws its legend through SILegend, so
       this is the one place that decides where they sit. */
    .si-legend { display: flex; flex-wrap: wrap; justify-content: center; gap: 12px; margin: 2px 0 8px; }
    .si-lg { display: inline-flex; align-items: center; gap: 5px; font-size: 11px; color: var(--ink-2); }
    .si-sw { width: 11px; height: 11px; border-radius: 3px; display: inline-block; }
    .si-mini { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
    @media (max-width: 620px) { .si-mini { grid-template-columns: minmax(0, 1fr); } }
    .si-minicard { border: 1px solid var(--rule-2); border-radius: 10px; padding: 6px 8px 4px; background: var(--bg); min-width: 0; }
    .si-mt { font-family: var(--mono); font-size: 10.5px; letter-spacing: .08em; color: var(--accent-2); font-weight: 600; margin-bottom: 2px; }
    .si-sub2 { font-family: var(--mono); font-size: 10px; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); margin-bottom: 4px; }
    .si-scroll { max-height: 480px; overflow: auto; }
    .si-hsvg { display: block; width: 100%; }
    .si-hlabel { fill: var(--ink-2); font-family: var(--mono); font-size: 9.5px; }
    .si-hval { fill: var(--muted); font-family: var(--mono); font-size: 9px; }
    .si-empty { color: var(--muted); font-size: 12px; padding: 22px 0; text-align: center;
      display: grid; place-items: center; }
    .si-note { font-size: 10.5px; color: var(--muted); margin: 6px 2px 2px; line-height: 1.45; }
    .si-status { color: var(--muted); font-size: 13px; padding: 40px 0; text-align: center; }
    .si-status code { font-family: var(--mono); font-size: 12px; color: var(--accent-2); }

    /* ── generated charts ── */
    .si-gen { display: flex; flex-direction: column; gap: 14px; margin-bottom: 14px; }
    .si-gcard { border: 1px solid var(--accent-2); border-radius: 14px; background: var(--panel);
      padding: 14px 14px 10px; box-shadow: 0 1px 10px rgba(0,0,0,.05); }
    /* Equal side columns, so the caption sits at the middle of the CARD and
       not merely between the tag and the buttons, which are different widths. */
    .si-ghd { display: grid; grid-template-columns: 1fr minmax(0, auto) 1fr;
      align-items: start; gap: 10px; }
    .si-ghd > :first-child { justify-self: start; }
    .si-gtag { font-family: var(--mono); font-size: 9.5px; letter-spacing: .1em;
      text-transform: uppercase; color: var(--accent-2); background: var(--accent-soft);
      border-radius: 5px; padding: 2px 6px; flex: 0 0 auto; margin-top: 2px; }
    .si-gacts { justify-self: end; display: flex; gap: 4px; }
    .si-gbtn { font-size: 11px; color: var(--muted); border: 1px solid var(--rule);
      background: var(--bg); border-radius: 7px; padding: 3px 9px; cursor: pointer; }
    .si-gbtn:hover { color: var(--ink); border-color: var(--rule-2); }

    /* ── options popup ── */
    .si-mask { position: fixed; inset: 0; background: rgba(0,0,0,.42); z-index: 70;
      display: grid; place-items: center; padding: 18px; }
    .si-modal { width: min(560px, 100%); max-height: 82vh; overflow: auto;
      background: var(--panel); border: 1px solid var(--rule-2); border-radius: 14px;
      box-shadow: 0 18px 48px rgba(0,0,0,.28); }
    .si-mhd { padding: 14px 16px 10px; border-bottom: 1px solid var(--rule); position: sticky;
      top: 0; background: var(--panel); z-index: 1; }
    .si-mt1 { font-family: var(--serif); font-size: 17px; color: var(--ink); line-height: 1.25; }
    .si-mt2 { font-family: var(--mono); font-size: 10.5px; color: var(--muted); margin-top: 3px; }
    .si-mbody { padding: 12px 16px 4px; }
    .si-ft { padding: 10px 16px 14px; display: flex; gap: 8px; justify-content: flex-end;
      border-top: 1px solid var(--rule); position: sticky; bottom: 0; background: var(--panel); }
    .si-fld { margin-bottom: 12px; }
    .si-lbl { font-family: var(--mono); font-size: 10px; letter-spacing: .07em;
      text-transform: uppercase; color: var(--muted); display: block; margin-bottom: 4px; }
    .si-hint { font-size: 10.5px; color: var(--muted); margin-top: 3px; line-height: 1.4; }
    .si-in, .si-sel { width: 100%; font-family: inherit; font-size: 12.5px; color: var(--ink);
      background: var(--bg); border: 1px solid var(--rule); border-radius: 8px; padding: 6px 8px; }
    .si-sel[multiple] { padding: 4px; }
    .si-row { display: flex; gap: 8px; }
    .si-row > * { flex: 1; min-width: 0; }
    .si-chips { display: flex; flex-wrap: wrap; gap: 4px; }
    .si-chip { font-size: 11.5px; padding: 4px 10px; border-radius: 999px; cursor: pointer;
      border: 1px solid var(--rule); background: var(--bg); color: var(--ink-2); }
    .si-chip.is-on { border-color: var(--accent-2); background: var(--accent-soft); color: var(--accent-2); }
    .si-go { font-size: 12.5px; padding: 7px 16px; border-radius: 9px; cursor: pointer;
      border: 1px solid var(--accent-2); background: var(--accent-2); color: #fff; }
    .si-go[disabled] { opacity: .5; cursor: default; }
    .si-cancel { font-size: 12.5px; padding: 7px 14px; border-radius: 9px; cursor: pointer;
      border: 1px solid var(--rule); background: var(--bg); color: var(--ink-2); }
  `;

  const d = data || {};

  return (
    <div className="si-wrap">
      <style>{CSS}</style>

      <div className="si-hdr">
        <div className="si-logo"><I.Chart size={20} /></div>
        <div>
          <h1 className="si-h1">Stats Illustrator</h1>
          <div className="si-sub">Rolling 7-day ERCOT market &amp; grid dashboard — live from the local database</div>
        </div>
        {/* No date here: every chart opens its own subtitle with the span it
            covers (siRangeText). The cards do not all cover the same span, so a
            single header date was wrong for whichever one stopped short. */}
      </div>

      {modal && (
        <SIChartModal
          topic={modal.topic}
          initial={modal.initial}
          onClose={() => setModal(null)}
          onSubmit={spec => {
            setModal(null);
            setGen(prev => [{ key: "g" + Date.now(), spec }].concat(
              prev.filter(g => g.spec.topic !== spec.topic)));
          }} />
      )}

      {gen.length > 0 && (
        <div className="si-gen">
          {gen.map(g => (
            <SIGenCard key={g.key} spec={g.spec}
              onReopen={() => setModal({
                topic: { id: g.spec.topic, title: g.spec.title, category: "", note: null },
                initial: g.spec.form_state })}
              onRemove={() => setGen(prev => prev.filter(x => x.key !== g.key))} />
          ))}
        </div>
      )}

      {state === "loading" && <div className="si-status">Loading dashboard…</div>}
      {state === "error" && (
        <div className="si-status">
          Couldn't load the dashboard feed.<br />
          Is WAMP (Apache + MySQL) serving <code>html/api/stats_dashboard.php</code>?
          {err ? <><br /><span style={{ fontSize: 11 }}>{err}</span></> : null}
        </div>
      )}

      {state === "ready" && (() => {
        const ph = d.prices_hub, am = d.as_mcpc, ld = d.load, cg = d.congestion, cov = d.coverage || {};
        const days = d.days, hours = d.hours;

        // One scale for every MCPC sub-plot, so a tall spike in one product
        // means the same thing as a tall spike in another.
        const asDomain = siDomain([].concat(
          ...am.types.map(t => [(am.series[t] || {}).dam, (am.series[t] || {}).rtm])));

        // Ranked bars have no time axis to read a span off, so they carry the
        // window they were summed over.
        const winRange = (days || []).length
          ? { from: days[0], to: days[days.length - 1], days: days.length } : null;

        const bothLegend = [
          { name: "Day-ahead (hourly)", color: SI_COL.dam },
          { name: "Real-time (15-minute)", color: SI_COL.sced },
        ];

        return (
          <div className="si-stack">
            {/* (a) settlement-point prices — DAM and RTM on the same axes */}
            <div className="si-card">
              <div className="si-ct">Settlement-point prices — {ph.point}</div>
              <div className="si-cs">
                {siRangeText(siCovered([ph.dam, ph.rtm], days))} · $/MWh — day-ahead held flat
                across each hour, real-time flat across each 15-minute interval
              </div>
              <SILegend items={bothLegend} />
              <SIXY days={days} hours={hours} yLabel="$/MWh" series={[
                { ...ph.dam, color: SI_COL.dam, width: 1.6 },
                { ...ph.rtm, color: SI_COL.sced, width: 1.4 },
              ]} />
              {cov.rtm_price_ivals < cov.rtm_price_max && (
                <div className="si-note">
                  Real-time coverage is partial: {cov.rtm_price_ivals} of {cov.rtm_price_max} 15-minute
                  intervals are in the database for this window. The line breaks across the intervals
                  that were never captured rather than drawing through them.
                </div>
              )}
            </div>

            {/* (b) AS MCPCs — two sub-plots a row, one shared y scale */}
            <div className="si-card">
              <div className="si-ct">Ancillary-service MCPCs by type</div>
              <div className="si-cs">
                {siRangeText(siCovered(
                  [].concat(...am.types.map(t => [(am.series[t] || {}).dam, (am.series[t] || {}).rtm])),
                  days))}{" · "}
                Clearing price $/MW, day-ahead against real-time. All five sub-plots share one y scale
                {asDomain ? ` (${siFmt(asDomain[0])} – ${siFmt(asDomain[1])})` : ""}, so their heights are comparable.
              </div>
              <SILegend items={bothLegend} />
              <div className="si-mini">
                {am.types.map(t => {
                  const s = am.series[t] || {};
                  return (
                    <div key={t} className="si-minicard">
                      <div className="si-mt">{t}</div>
                      <SIXY days={days} hours={hours} yLabel="$/MW" domain={asDomain} series={[
                        { ...(s.dam || { x: [], y: [], step: 1 }), color: SI_COL.dam, width: 1.5 },
                        { ...(s.rtm || { x: [], y: [], step: 0.25 }), color: SI_COL.sced, width: 1.3 },
                      ]} />
                    </div>
                  );
                })}
              </div>
            </div>

            {/* (c) system-wide load — day-ahead forecast against realized */}
            <div className="si-card">
              <div className="si-ct">System-wide load — forecast vs actual</div>
              <div className="si-cs">
                {siRangeText(siCovered([
                  { x: (ld.forecast || []).map((_, i) => i), y: ld.forecast || [] },
                  { x: (ld.actual || []).map((_, i) => i), y: ld.actual || [] },
                ], days))} · MW by hour (GEN-55). Day-ahead forecast against realized load,
                each held flat across its hour; the gap between them is the day-ahead forecast error.
              </div>
              <SILegend items={[
                { name: "Day-ahead forecast", color: SI_COL.dam },
                { name: "Real-time actual", color: SI_COL.sced },
              ]} />
              <SIXY days={days} hours={hours} yLabel="MW" series={[
                { x: (ld.forecast || []).map((_, i) => i), y: ld.forecast || [], step: 1,
                  color: SI_COL.dam, width: 1.6 },
                { x: (ld.actual || []).map((_, i) => i), y: ld.actual || [], step: 1,
                  color: SI_COL.sced, width: 1.4 },
              ]} />
              {cov.actual_hours < cov.load_hours_max && (
                <div className="si-note">
                  Realized load covers {cov.actual_hours} of {cov.load_hours_max} hours in this
                  window — GEN-55 publishes a day's actuals the following morning.
                </div>
              )}
            </div>

            {/* (d) + (e) congestion rents — a card each, stacked. The two
                   markets bind different constraints, so they are ranked
                   independently and share neither an axis nor a row. */}
            <div className="si-card">
              <div className="si-ct">Top-20 congestion rents — Day-Ahead</div>
              <div className="si-cs">
                {siRangeText(winRange)} · NP4-191. Shadow price × constraint value, summed over
                the window ($), from → to station
              </div>
              <div className="si-scroll">
                <SIHBar color={SI_COL.dam} empty="No DAM congestion in this window."
                        rows={(cg.dam || []).map(c => ({
                          label: (c.from || "?") + " → " + (c.to || "?"), value: c.rent }))} />
              </div>
            </div>

            <div className="si-card">
              <div className="si-ct">Top-20 congestion rents — Real-Time / SCED</div>
              <div className="si-cs">
                {siRangeText(winRange)} · NP6-86. Shadow price × constraint value × 5/60, summed
                over the window ($), from → to station
              </div>
              <div className="si-scroll">
                <SIHBar color={SI_COL.sced} empty="No SCED congestion in this window."
                        rows={(cg.sced || []).map(c => ({
                          label: (c.from || "?") + " → " + (c.to || "?"), value: c.rent }))} />
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
window.StatsIllustratorHome = StatsIllustratorHome;

// ─── Gallery ─────────────────────────────────────────────────────────────────
// Keyword-first browser over the chart PNGs in Documents Database/GALLERY.
// Three stacked sections, each one opened by the section above it:
//   1) keyword search — hint words filter the ERCOT market vocabulary
//      (MySQL gallery.keyword_id) and surface the matches as clickable buttons
//   2) chart list     — the charts linked to the chosen keyword (gallery_keywords),
//      chart_id and chart title both clickable
//   3) chart view     — that chart's PNG, full width in the content window
// The chart's source record (document, page, meeting, meeting date) renders in
// the Quick runs panel — see GalleryChartCard in rightpanel.jsx. Everything reads
// live from html/api/gallery.php → MySQL `gallery`; nothing here is a snapshot.
const GAL_ENDPOINT = "/Power.Talks/html/api/gallery.php";

// Keyword buttons shown at once. The vocabulary is ~93 terms, so this only
// bites on a very loose hint — the count line says how many were held back.
const GAL_MAX_SUGGESTIONS = 36;

// "p. 4" — the gallery is sourced from stakeholder PDFs only.
function galPageLabel(c) {
  if (!c || !c.page_num) return "";
  return "p. " + c.page_num;
}

// Rank one vocabulary entry against the typed hint — lower sorts first,
// null means "no match". Every hint word has to appear in the term, its
// acronym, or its category, so "reserve service" narrows rather than widens.
function galRank(k, q) {
  const term = (k.term || "").toLowerCase();
  const acr = (k.acronym || "").toLowerCase();
  const cat = (k.category || "").toLowerCase();
  // With no hint typed, the landing offers only the keywords that actually have
  // charts to open — the rest of the vocabulary appears as soon as you type.
  if (!q) return k.chart_count > 0 ? 0 : null;
  const hay = term + " \u0001 " + acr + " \u0001 " + cat;
  const words = q.split(/\s+/).filter(Boolean);
  if (!words.every(w => hay.indexOf(w) !== -1)) return null;
  if (term === q) return 0;
  if (term.indexOf(q) === 0) return 1;
  if (acr && acr === q) return 2;
  if (new RegExp("\\b" + q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).test(term)) return 3;
  if (term.indexOf(q) !== -1) return 4;
  if (acr && acr.indexOf(q) !== -1) return 5;
  return 6;
}

const GAL_CSS = `
  .gal-wrap { padding: 4px 2px 24px; }
  .gal-hdr { display: flex; align-items: center; gap: 12px; margin: 4px 0 18px; }
  .gal-logo { width: 38px; height: 38px; border-radius: 10px; background: var(--accent-soft);
    color: var(--accent-2); display: grid; place-items: center; flex: 0 0 auto; }
  .gal-h1 { font-family: var(--serif); font-size: 26px; color: var(--ink); margin: 0; line-height: 1.1; }
  .gal-sub { font-size: 12.5px; color: var(--muted); margin-top: 2px; }
  .gal-count { margin-left: auto; font-family: var(--mono); font-size: 11px; color: var(--accent-2);
    background: var(--accent-soft); border: 1px solid var(--rule-2); padding: 5px 10px; border-radius: 8px;
    white-space: nowrap; }
  .gal-stack { display: flex; flex-direction: column; gap: 14px; }
  .gal-card { border: 1px solid var(--rule); border-radius: 14px; background: var(--panel); padding: 14px; }
  .gal-step { font-family: var(--mono); font-size: 9.5px; letter-spacing: .1em; text-transform: uppercase;
    color: var(--muted); margin-bottom: 7px; }
  .gal-ct { font-size: 14px; font-weight: 600; color: var(--ink); }
  .gal-cs { font-size: 11.5px; color: var(--muted); margin: 1px 0 10px; line-height: 1.45; }

  .gal-search { display: flex; align-items: center; gap: 9px; border: 1px solid var(--rule-2);
    border-radius: 10px; background: var(--bg); padding: 9px 12px; transition: border-color .15s; }
  .gal-search:focus-within { border-color: var(--accent); }
  .gal-search input { flex: 1; min-width: 0; border: none; outline: none; background: transparent;
    color: var(--ink); font-size: 13.5px; font-family: inherit; }
  .gal-search input::placeholder { color: var(--muted); }
  .gal-xbtn { border: none; background: transparent; color: var(--muted); cursor: pointer; padding: 2px;
    display: grid; place-items: center; border-radius: 5px; }
  .gal-xbtn:hover { color: var(--ink); background: var(--rule-2); }
  .gal-hint { font-size: 11px; color: var(--muted); margin: 9px 0 8px; }
  .gal-hint b { color: var(--ink-2); font-weight: 600; }

  .gal-kws { display: flex; flex-wrap: wrap; gap: 7px; }
  .gal-kw { display: inline-flex; align-items: center; gap: 7px; cursor: pointer;
    border: 1px solid var(--rule-2); background: var(--bg); color: var(--ink);
    border-radius: 99px; padding: 5px 7px 5px 11px; font-size: 12px; font-family: inherit;
    text-align: left; transition: border-color .15s, background .15s, transform .1s; }
  .gal-kw:hover { border-color: var(--accent); transform: translateY(-1px); }
  .gal-kw.is-on { border-color: var(--accent); background: var(--accent-soft); color: var(--accent-2); font-weight: 600; }
  .gal-kw.is-empty { color: var(--muted); }
  .gal-kwn { font-family: var(--mono); font-size: 10px; min-width: 20px; text-align: center;
    padding: 1px 5px; border-radius: 99px; background: var(--rule-2); color: var(--ink-2); }
  .gal-kw.is-on .gal-kwn { background: var(--accent); color: #fff; }
  .gal-kw.is-empty .gal-kwn { background: transparent; border: 1px dashed var(--rule-2); color: var(--muted); }

  .gal-rows { display: flex; flex-direction: column; }
  .gal-row { display: grid; grid-template-columns: 178px 1fr auto; align-items: baseline; gap: 10px;
    padding: 8px 8px; border-radius: 8px; border-bottom: 1px solid var(--rule-2); }
  .gal-row:last-child { border-bottom: none; }
  .gal-row:hover { background: var(--bg); }
  .gal-row.is-on { background: var(--accent-soft); }
  @media (max-width: 720px) {
    .gal-row { grid-template-columns: 1fr; gap: 2px; }
  }
  .gal-cid, .gal-ctitle { border: none; background: transparent; padding: 0; cursor: pointer;
    text-align: left; font-family: inherit; text-decoration: underline;
    text-decoration-color: var(--rule-2); text-underline-offset: 2px; }
  .gal-cid { font-family: var(--mono); font-size: 11px; color: var(--accent-2); white-space: nowrap; }
  .gal-ctitle { font-size: 13px; color: var(--ink); line-height: 1.4; }
  .gal-cid:hover, .gal-ctitle:hover { text-decoration-color: var(--accent); color: var(--accent); }
  .gal-row.is-on .gal-cid, .gal-row.is-on .gal-ctitle { color: var(--accent-2); font-weight: 600; }
  .gal-cmeta { font-family: var(--mono); font-size: 10px; color: var(--muted); white-space: nowrap; }
  .gal-scroll { max-height: 440px; overflow: auto; margin: 0 -4px; padding: 0 4px; }

  .gal-figtitle { font-family: var(--serif); font-size: 17px; color: var(--ink); line-height: 1.3; }
  .gal-figsub { font-family: var(--mono); font-size: 10.5px; color: var(--muted); margin: 4px 0 11px; line-height: 1.6; }
  .gal-imgwrap { display: block; border: 1px solid var(--rule-2); border-radius: 10px; overflow: hidden;
    background: #fff; padding: 8px; }
  .gal-img { width: 100%; height: auto; display: block; }
  .gal-figfoot { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; margin-top: 11px; }
  .gal-figfoot .lbl { font-family: var(--mono); font-size: 9.5px; letter-spacing: .1em;
    text-transform: uppercase; color: var(--muted); margin-right: 2px; }

  .gal-empty { color: var(--muted); font-size: 12px; padding: 20px 0; text-align: center; }
  .gal-status { color: var(--muted); font-size: 13px; padding: 36px 0; text-align: center; line-height: 1.6; }
  .gal-status code { font-family: var(--mono); font-size: 12px; color: var(--accent-2); }
`;

function GalleryHome({ keyword, onKeywordClick, chartId, onChartClick }) {
  // (1) the vocabulary — fetched once, then filtered in the browser so the
  // suggestions appear as fast as the user types.
  const [vocab, setVocab] = React.useState([]);
  const [totalCharts, setTotalCharts] = React.useState(null);
  const [vState, setVState] = React.useState("loading");
  const [vErr, setVErr] = React.useState("");
  const [query, setQuery] = React.useState("");

  // (2) charts carrying the selected keyword
  const [charts, setCharts] = React.useState([]);
  const [cState, setCState] = React.useState("idle");

  // (3) the selected chart's own record
  const [chart, setChart] = React.useState(null);
  const [iState, setIState] = React.useState("idle");

  const listRef = React.useRef(null);
  const figRef = React.useRef(null);

  const kid = keyword ? keyword.keyword_id : null;

  React.useEffect(() => {
    setVState("loading");
    fetch(GAL_ENDPOINT + "?action=keywords", { cache: "no-store" })
      .then(r => r.ok ? r.json() : Promise.reject("HTTP " + r.status))
      .then(d => {
        if (d && d.error) { setVErr(d.error); setVState("error"); return; }
        setVocab(d.keywords || []);
        setTotalCharts(d.total_charts);
        setVState("ready");
      })
      .catch(e => { setVErr(String(e)); setVState("error"); });
  }, []);

  React.useEffect(() => {
    if (!kid) { setCharts([]); setCState("idle"); return; }
    let live = true;
    setCState("loading");
    fetch(GAL_ENDPOINT + "?action=charts&keyword_id=" + encodeURIComponent(kid), { cache: "no-store" })
      .then(r => r.ok ? r.json() : Promise.reject("HTTP " + r.status))
      .then(d => {
        if (!live) return;
        if (d && d.error) { setCharts([]); setCState("error"); return; }
        setCharts(d.charts || []);
        setCState("ready");
      })
      .catch(() => { if (live) setCState("error"); });
    return () => { live = false; };
  }, [kid]);

  React.useEffect(() => {
    if (!chartId) { setChart(null); setIState("idle"); return; }
    let live = true;
    setIState("loading");
    fetch(GAL_ENDPOINT + "?action=chart&chart_id=" + encodeURIComponent(chartId), { cache: "no-store" })
      .then(r => r.ok ? r.json() : Promise.reject("HTTP " + r.status))
      .then(d => {
        if (!live) return;
        if (d && d.error) { setChart(null); setIState("error"); return; }
        setChart(d.chart || null);
        setIState("ready");
      })
      .catch(() => { if (live) setIState("error"); });
    return () => { live = false; };
  }, [chartId]);

  // Bring each newly opened section into view without yanking the page.
  React.useEffect(() => {
    if (cState === "ready" && listRef.current) {
      listRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [cState, kid]);
  React.useEffect(() => {
    if (iState === "ready" && figRef.current) {
      figRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [iState, chartId]);

  const q = query.trim().toLowerCase();
  const matches = React.useMemo(() => {
    const scored = [];
    (vocab || []).forEach(k => {
      const r = galRank(k, q);
      if (r !== null) scored.push({ k: k, r: r });
    });
    scored.sort((a, b) => (a.r - b.r)
      || (b.k.chart_count - a.k.chart_count)
      || a.k.term.localeCompare(b.k.term));
    return scored.map(s => s.k);
  }, [vocab, q]);

  const shown = matches.slice(0, GAL_MAX_SUGGESTIONS);
  const held = matches.length - shown.length;
  const charted = (vocab || []).filter(k => k.chart_count > 0).length;

  return (
    <div className="gal-wrap">
      <style>{GAL_CSS}</style>

      <div className="gal-hdr">
        <div className="gal-logo"><I.Folder size={20} /></div>
        <div>
          <h1 className="gal-h1">Gallery</h1>
          <div className="gal-sub">Charts pulled out of ERCOT meeting documents, indexed by market keyword</div>
        </div>
        {vState === "ready" && totalCharts != null && (
          <div className="gal-count">{totalCharts.toLocaleString()} charts · {charted} keywords</div>
        )}
      </div>

      {vState === "loading" && <div className="gal-status">Loading the keyword index…</div>}
      {vState === "error" && (
        <div className="gal-status">
          Couldn't load the gallery index.<br />
          Is WAMP (Apache + MySQL) serving <code>html/api/gallery.php</code>?
          {vErr ? <><br /><span style={{ fontSize: 11 }}>{vErr}</span></> : null}
        </div>
      )}

      {vState === "ready" && (
        <div className="gal-stack">

          {/* ── 1. keyword search ─────────────────────────────────────────── */}
          <div className="gal-card">
            <div className="gal-step">Step 1</div>
            <div className="gal-ct">Keyword search</div>
            <div className="gal-cs">
              Type a hint word — matching ERCOT market keywords appear below as buttons. The count on each
              button is how many gallery charts carry that keyword.
            </div>
            <div className="gal-search">
              <I.Search size={15} stroke="var(--muted)" />
              <input
                type="text"
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="reserve, forecast, congestion, storage, load…"
                aria-label="Keyword hint words"
                autoComplete="off"
              />
              {query && (
                <button className="gal-xbtn" onClick={() => setQuery("")} aria-label="Clear search">
                  <I.Close size={13} />
                </button>
              )}
            </div>

            <div className="gal-hint">
              {q
                ? <><b>{matches.length}</b> keyword{matches.length === 1 ? "" : "s"} match “{query.trim()}”
                    {held > 0 ? <> — showing the first {shown.length}, keep typing to narrow</> : null}</>
                : <>Type a hint word to search all <b>{vocab.length}</b> terms in the market
                    vocabulary — <b>{charted}</b> of them have charts to open.</>}
            </div>

            {!q
              ? null
              : shown.length === 0
              ? <div className="gal-empty">No keyword matches those hint words.</div>
              : <div className="gal-kws">
                  {shown.map(k => (
                    <button
                      key={k.keyword_id}
                      className={`gal-kw ${kid === k.keyword_id ? "is-on" : ""} ${k.chart_count === 0 ? "is-empty" : ""}`}
                      title={k.description || k.term}
                      onClick={() => onKeywordClick && onKeywordClick({ keyword_id: k.keyword_id, term: k.term })}
                    >
                      <span>{k.term}</span>
                      <span className="gal-kwn">{k.chart_count}</span>
                    </button>
                  ))}
                </div>}
          </div>

          {/* ── 2. charts carrying the keyword ────────────────────────────── */}
          {keyword && (
            <div className="gal-card" ref={listRef}>
              <div className="gal-step">Step 2</div>
              <div className="gal-ct">
                Charts tagged “{keyword.term}”
                {cState === "ready" ? ` — ${charts.length}` : ""}
              </div>
              <div className="gal-cs">Click a chart ID or its title to open the image.</div>

              {cState === "loading" && <div className="gal-empty">Loading charts…</div>}
              {cState === "error" && <div className="gal-empty">Couldn't load the chart list for this keyword.</div>}
              {cState === "ready" && charts.length === 0 && (
                <div className="gal-empty">No gallery chart carries this keyword yet.</div>
              )}
              {cState === "ready" && charts.length > 0 && (
                <div className="gal-scroll">
                  <div className="gal-rows">
                    {charts.map(c => (
                      <div key={c.chart_id} className={`gal-row ${chartId === c.chart_id ? "is-on" : ""}`}>
                        <button className="gal-cid" onClick={() => onChartClick && onChartClick(c.chart_id)}>
                          {c.chart_id}
                        </button>
                        <button className="gal-ctitle" onClick={() => onChartClick && onChartClick(c.chart_id)}>
                          {c.chart_title || "(untitled chart)"}
                        </button>
                        <div className="gal-cmeta">
                          {[c.doc_group, c.doc_time, galPageLabel(c)].filter(Boolean).join(" · ")}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ── 3. the chart itself ───────────────────────────────────────── */}
          {chartId && (
            <div className="gal-card" ref={figRef}>
              <div className="gal-step">Step 3</div>
              {iState === "loading" && <div className="gal-empty">Loading chart…</div>}
              {iState === "error" && <div className="gal-empty">Couldn't load this chart record.</div>}
              {iState === "ready" && chart && (
                <>
                  <div className="gal-figtitle">{chart.chart_title || chart.chart_id}</div>
                  <div className="gal-figsub">
                    {[chart.chart_id, chart.doc_name, galPageLabel(chart),
                      chart.group_name, chart.doc_time].filter(Boolean).join("  ·  ")}
                  </div>
                  {chart.image_exists
                    ? <a className="gal-imgwrap" href={chart.image_url} target="_blank" rel="noreferrer"
                         title="Open the full-size PNG in a new tab">
                        <img className="gal-img" src={chart.image_url}
                             alt={chart.chart_title || chart.chart_id} />
                      </a>
                    : <div className="gal-empty">
                        This record has no PNG on disk — <code>{chart.chart_id}.png</code> is missing from
                        Documents Database/GALLERY.
                      </div>}
                  {(chart.keywords || []).length > 0 && (
                    <div className="gal-figfoot">
                      <span className="lbl">Keywords</span>
                      {chart.keywords.map(k => (
                        <button
                          key={k.keyword_id}
                          className={`gal-kw ${kid === k.keyword_id ? "is-on" : ""}`}
                          onClick={() => onKeywordClick && onKeywordClick({ keyword_id: k.keyword_id, term: k.keyword })}
                        >
                          <span>{k.keyword}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
window.GalleryHome = GalleryHome;
window.galPageLabel = galPageLabel;
