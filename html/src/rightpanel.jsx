// Profiles written before the unified skill schema store reason_for_revision
// as an array; newer ones store a single string. Normalize to an array.
function asList(v) { return Array.isArray(v) ? v : (v ? [v] : []); }

// Shared card CSS — used by both the per-issue RuleProfileCard and the
// category-level CategoryIntroCard so the two follow the same formatting.
const NP_CARD_CSS = `
  .np-status-row { display:flex; align-items:center; gap:8px; margin-bottom:12px; }
  .np-badge { padding:2px 10px; border-radius:99px; font-family:var(--mono); font-size:10px; font-weight:600; letter-spacing:.06em; }
  .np-num { font-family:var(--mono); font-size:12px; font-weight:700; color:var(--accent-2); }
  .np-title { font-family:var(--serif); font-size:16px; font-weight:400; color:var(--ink); line-height:1.3; margin-bottom:14px; }
  .np-divider { border:0; border-top:1px dashed var(--rule-2); margin:12px 0; }
  .np-sec-lbl { font-family:var(--mono); font-size:9.5px; letter-spacing:.1em; text-transform:uppercase; color:var(--muted); margin-bottom:6px; }
  .np-body { font-size:12.5px; color:var(--ink-2); line-height:1.55; }
  .np-proto-tag { font-family:var(--mono); font-size:10.5px; color:var(--accent-2); padding:3px 8px; border-radius:5px; background:var(--accent-soft); border:1px solid var(--rule-2); display:block; margin-bottom:4px; }
  .np-reason-chip { font-size:11px; color:var(--ink-2); padding:3px 8px; border-radius:99px; border:1px solid var(--rule-2); background:var(--bg); display:inline-block; margin:0 4px 4px 0; }
  .np-tl { display:flex; flex-direction:column; position:relative; }
  .np-tl::before { content:""; position:absolute; left:6px; top:6px; bottom:6px; width:1px; background:var(--rule-2); }
  .np-tl-row { display:flex; align-items:flex-start; gap:10px; padding:4px 0; }
  .np-tl-dot { width:13px; height:13px; border-radius:50%; flex-shrink:0; border:2px solid var(--accent); background:var(--bg); z-index:1; margin-top:1px; }
  .np-tl-dot.last { background:var(--accent); }
  .np-tl-date { font-family:var(--mono); font-size:9.5px; color:var(--muted); white-space:nowrap; min-width:68px; margin-top:2px; }
  .np-tl-ev { font-size:11.5px; color:var(--ink-2); }
  .np-tl-ev b { color:var(--ink); font-weight:600; }
  .np-dl { color:var(--accent-2); text-decoration:none; border-bottom:1px solid var(--rule-2); word-break:break-all; }
  .np-dl:hover { color:var(--accent); border-bottom-color:var(--accent); }
  .np-dl-arrow { font-family:var(--mono); font-size:10px; opacity:.7; white-space:nowrap; }
`;

// One Quick runs card for all market rules categories. Fetches the issue's
// Profile.json (unified skill schema) and renders the standard field set:
// Sponsor (name, email, phone), Market Segment, Requested Resolution,
// Date Posted, Timeline. (Governing-document sections were removed from this
// card 2026-06-12; the Reason for Revision section was removed 2026-08-12 —
// the checked reason now lives in the center "Background" section instead.)
// Every field label is always shown; missing values render as an em dash.
const RULE_CARD_CFG = {
  COPMGRR: { pad: 3 },
};

function RuleProfileCard({ cat, num }) {
  const cfg = RULE_CARD_CFG[cat] || {};
  const idStr = cfg.pad ? String(num).padStart(cfg.pad, "0") : String(num);
  const issueId = `${cat}${idStr}`;

  const [profile, setProfile] = React.useState(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState(null);

  React.useEffect(() => {
    setLoading(true); setError(null); setProfile(null);
    fetch(`/Power.Talks/Documents%20Database/ERCOT.MKT.RULES/${cat}/${issueId}/Quick%20runs/${issueId}%20Profile.json`, { cache: "no-store" })
      .then(r => r.ok ? r.json() : Promise.reject(`HTTP ${r.status}`))
      .then(d => { setProfile(d); setLoading(false); })
      .catch(e => { setError(String(e)); setLoading(false); });
  }, [cat, num]);

  const STATUS_COLOR = { Approved: "var(--ok)", Withdrawn: "var(--muted)", Rejected: "var(--warn)", Pending: "var(--warn)" };
  const sc = profile ? (STATUS_COLOR[profile.status] || "var(--muted)") : "var(--muted)";

  if (loading) return <div style={{ padding: "24px 0", textAlign: "center", color: "var(--muted)", fontFamily: "var(--mono)", fontSize: 11 }}>Loading profile…</div>;
  if (error) {
    const isNetwork = error.toLowerCase().includes("failed to fetch") || error.toLowerCase().includes("networkerror");
    return (
      <div style={{ padding: "12px 0", color: "var(--muted)", fontFamily: "var(--mono)", fontSize: 11, lineHeight: 1.6 }}>
        {isNetwork
          ? <>No profile loaded — open via <span style={{ color: "var(--accent-2)" }}>http://localhost</span>, not file://.</>
          : error.includes("404")
            ? <>Profile not yet generated for {issueId}.<br/>Run the <span style={{ color: "var(--accent-2)" }}>ERCOT Market Rules Profile</span> skill to create it.</>
            : <>Could not load profile. ({error})</>
        }
      </div>
    );
  }
  if (!profile) return null;

  // Always render the label; show an em dash when the value was not extracted.
  const Field = ({ label, value }) => (
    <div style={{ marginBottom: 10 }}>
      <div style={{ fontFamily: "var(--mono)", fontSize: "9.5px", letterSpacing: ".1em", textTransform: "uppercase", color: "var(--muted)", marginBottom: 3 }}>{label}</div>
      <div style={{ fontSize: "12.5px", color: "var(--ink-2)", lineHeight: 1.4 }}>{value || "—"}</div>
    </div>
  );

  const timeline = profile.timeline || [];

  return (
    <div>
      <style>{NP_CARD_CSS}</style>

      <div className="np-status-row">
        <span className="np-num">{issueId}</span>
        <span className="np-badge" style={{ background: sc + "22", color: sc }}>{profile.status || "—"}</span>
      </div>
      <div className="np-title">{profile.title || issueId}</div>

      <Field label="Sponsor" value={profile.sponsor_name && (profile.sponsor_company ? `${profile.sponsor_name} · ${profile.sponsor_company}` : profile.sponsor_name)} />
      <Field label="Email"   value={profile.sponsor_email} />
      <Field label="Phone"   value={profile.sponsor_phone} />

      <hr className="np-divider" />
      <Field label="Market Segment"       value={profile.market_segment} />
      <Field label="Requested Resolution" value={profile.timeline_requested_resolution} />
      <Field label="Date Posted"          value={profile.date_posted_decision} />

      <hr className="np-divider" />
      <div className="np-sec-lbl">Timeline</div>
      {timeline.length > 0
        ? <div className="np-tl">
            {timeline.map((t, i) => (
              <div key={i} className="np-tl-row">
                <div className={`np-tl-dot ${i === timeline.length - 1 ? "last" : ""}`} />
                <span className="np-tl-date">{t.date || "—"}</span>
                <span className="np-tl-ev"><b>{t.event}</b></span>
              </div>
            ))}
          </div>
        : <div style={{ fontSize: "12.5px", color: "var(--ink-2)" }}>—</div>}
    </div>
  );
}

// Shown in the right panel when a single submitted document is open (a row in
// the center "Documents Submitted" list was clicked). Doc-level fields come from
// the clicked entry (`doc`); issue-level fields (requested resolution, related
// market sections) are read from the issue Profile.json.
function DocumentProfileCard({ doc }) {
  const [issue, setIssue] = React.useState(null);
  React.useEffect(() => {
    if (!doc || !doc.cat || !doc.issueId) { setIssue(null); return; }
    fetch(`/Power.Talks/Documents%20Database/ERCOT.MKT.RULES/${doc.cat}/${encodeURIComponent(doc.issueId)}/Quick%20runs/${encodeURIComponent(doc.issueId)}%20Profile.json`, { cache: "no-store" })
      .then(r => r.ok ? r.json() : Promise.reject())
      .then(setIssue).catch(() => setIssue({}));
  }, [doc && doc.cat, doc && doc.issueId]);
  if (!doc) return null;

  const Field = ({ label, value }) => (
    <div style={{ marginBottom: 10 }}>
      <div style={{ fontFamily: "var(--mono)", fontSize: "9.5px", letterSpacing: ".1em", textTransform: "uppercase", color: "var(--muted)", marginBottom: 3 }}>{label}</div>
      <div style={{ fontSize: "12.5px", color: "var(--ink-2)", lineHeight: 1.4 }}>{value || "—"}</div>
    </div>
  );
  const sections = (issue && issue.governing_document_sections) || [];
  const title = doc.title || (doc.file || "").replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ");
  return (
    <div>
      <style>{NP_CARD_CSS}</style>
      <div className="np-status-row">
        <span className="np-num">{doc.issueId}</span>
        <span className="np-badge" style={{ background: "var(--accent-soft)", color: "var(--accent-2)" }}>{doc.doc_type || "Document"}</span>
      </div>
      <div className="np-title">{title}</div>

      <Field label="Number" value={doc.issueId} />
      <Field label="Date Posted" value={doc.date_posted || doc.date} />
      <Field label="Sponsor" value={issue && (issue.sponsor_name && (issue.sponsor_company ? `${issue.sponsor_name} · ${issue.sponsor_company}` : issue.sponsor_name))} />
      <Field label="Email" value={issue && issue.sponsor_email} />
      <Field label="Phone" value={issue && issue.sponsor_phone} />
      <Field label="Requested Resolution" value={issue && issue.timeline_requested_resolution} />

      <hr className="np-divider" />
      <div className="np-sec-lbl">Related Market Sections</div>
      {sections.length > 0
        ? <div>{sections.map((s, i) => <span key={i} className="np-proto-tag">{s}</span>)}</div>
        : <div className="np-body">—</div>}
    </div>
  );
}

// Shown under "For the talk" when a Paper Trails category homepage is open
// and no issue is selected. Content comes from window.DATA.CATEGORY_INTROS.
// Formatting mirrors RuleProfileCard (shared NP_CARD_CSS): status row with
// badge, serif title, mono section labels, dashed dividers, always-shown
// labels with em-dash fallbacks, and the dotted timeline for meetings.
function CategoryIntroCard({ code }) {
  const intro = (window.DATA.CATEGORY_INTROS || {})[code];
  if (!intro) return <p className="pt-runs-note">No introduction available for {code}.</p>;

  const today = new Date().toISOString().slice(0, 10);
  const upcoming = (intro.upcomingMeetings || []).filter(m => m.date > today).slice(0, 4);

  const Field = ({ label, value }) => (
    <div style={{ marginBottom: 10 }}>
      <div style={{ fontFamily: "var(--mono)", fontSize: "9.5px", letterSpacing: ".1em", textTransform: "uppercase", color: "var(--muted)", marginBottom: 3 }}>{label}</div>
      <div style={{ fontSize: "12.5px", color: "var(--ink-2)", lineHeight: 1.4 }}>{value || "—"}</div>
    </div>
  );

  return (
    <div>
      <style>{NP_CARD_CSS}</style>

      <div className="np-status-row">
        <span className="np-num">{code}</span>
        <span className="np-badge" style={{ background: "var(--accent-soft)", color: "var(--accent-2)" }}>{intro.reviewBody || "—"}</span>
      </div>
      <div className="np-title">{intro.fullName || code}</div>

      <div className="np-sec-lbl">History</div>
      <div className="np-body">{intro.history || "—"}</div>

      <hr className="np-divider" />
      <div className="np-sec-lbl">Function &amp; Purpose</div>
      <div className="np-body">{intro.purpose || "—"}</div>

      <hr className="np-divider" />
      <div className="np-sec-lbl">Current Leadership</div>
      {asList(intro.leadership).length > 0
        ? asList(intro.leadership).map((l, i) => <Field key={i} label={l.role} value={l.name} />)
        : <div className="np-body" style={{ marginBottom: 10 }}>—</div>}

      <hr className="np-divider" />
      <div className="np-sec-lbl">Upcoming Meetings</div>
      {upcoming.length > 0
        ? <div className="np-tl">
            {upcoming.map((m, i) => (
              <div key={i} className="np-tl-row">
                <div className={`np-tl-dot ${i === 0 ? "last" : ""}`} />
                <span className="np-tl-date">{m.date}</span>
                <span className="np-tl-ev"><b>{m.name}</b></span>
              </div>
            ))}
          </div>
        : <div className="np-body">No scheduled {intro.reviewBody} meetings on file — check ercot.com/committees.</div>}
    </div>
  );
}

// Quick runs "For the talk" card for a Meeting Tracks meeting. Fetches the
// meeting's Profile.json (ERCOT Stakeholder Meeting Profile skill) and renders
// it; falls back gracefully when the profile has not been generated yet — the
// same pattern as RuleProfileCard.
function MeetingProfileCard({ committee, date }) {
  const [data, setData] = React.useState(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState(null);
  // "group" → group summary (default, from the manifest); "meeting" → a profile.
  const mode = date ? "meeting" : "group";

  React.useEffect(() => {
    if (!committee) { setData(null); setError(null); setLoading(false); return; }
    setLoading(true); setError(null); setData(null);
    const base = "/Power.Talks/Documents%20Database/ERCOT.STKHDR.MEETS";
    const url = date
      ? `${base}/${encodeURIComponent(committee)}/${encodeURIComponent(date)}/Quick%20runs/${encodeURIComponent(committee + "-" + date)}%20Profile.json`
      : `${base}/${encodeURIComponent(committee)}/_manifest.json`;
    fetch(url, { cache: "no-store" })
      .then(r => r.ok ? r.json() : Promise.reject(`HTTP ${r.status}`))
      .then(d => { setData(d); setLoading(false); })
      .catch(e => { setError(String(e)); setLoading(false); });
  }, [committee, date]);

  const monoLabel = { fontFamily: "var(--mono)", fontSize: "9.5px", letterSpacing: ".1em", textTransform: "uppercase", color: "var(--muted)", marginBottom: 3 };
  const Field = ({ label, value }) => (
    <div style={{ marginBottom: 10 }}>
      <div style={monoLabel}>{label}</div>
      <div style={{ fontSize: "12.5px", color: "var(--ink-2)", lineHeight: 1.4 }}>{value || "—"}</div>
    </div>
  );
  const Bullets = ({ items }) => (
    <ul style={{ margin: "2px 0 10px", paddingLeft: 18, fontSize: "12.5px", color: "var(--ink-2)", lineHeight: 1.5 }}>
      {items.map((it, i) => <li key={i} style={{ marginBottom: 3 }}>{it}</li>)}
    </ul>
  );

  if (!committee) return <p className="pt-runs-note" style={{ color: "var(--muted)" }}>Select a group to see its summary.</p>;
  if (loading) return <div style={{ padding: "24px 0", textAlign: "center", color: "var(--muted)", fontFamily: "var(--mono)", fontSize: 11 }}>Loading…</div>;
  if (error) {
    const net = error.toLowerCase().includes("failed to fetch") || error.toLowerCase().includes("networkerror");
    return (
      <div style={{ padding: "12px 0", color: "var(--muted)", fontFamily: "var(--mono)", fontSize: 11, lineHeight: 1.6 }}>
        {net
          ? <>Not loaded — open via <span style={{ color: "var(--accent-2)" }}>http://localhost</span>, not file://.</>
          : mode === "meeting"
          ? <>Profile not yet generated for {committee} {date}.<br/>Run the <span style={{ color: "var(--accent-2)" }}>ERCOT Stakeholder Meeting Profile</span> skill to create it.</>
          : <>No group summary on file for {committee}.</>}
      </div>
    );
  }
  if (!data) return null;

  const group = data.group_summary || {};
  const votingParties = group.voting_parties || [];

  // Shared group summary block (leadership + voting parties + structure).
  const GroupBlock = (
    <>
      <Field label="Chair" value={data.chair} />
      <Field label="Vice Chair" value={data.vice_chair} />
      {(group.overview || group.leadership || votingParties.length || group.voting_structure) && (
        <>
          <hr className="np-divider" />
          <div className="np-sec-lbl">Group Summary</div>
          {group.overview && <div className="np-body" style={{ marginBottom: 8 }}>{group.overview}</div>}
          {group.leadership && <Field label="Leadership" value={group.leadership} />}
          {votingParties.length > 0 && (
            <div style={{ marginBottom: 10 }}>
              <div style={monoLabel}>Voting Parties</div>
              <Bullets items={votingParties} />
            </div>
          )}
          {group.voting_structure && <Field label="Voting Structure" value={group.voting_structure} />}
        </>
      )}
    </>
  );

  // Default view: the group summary, shown as soon as a group is opened.
  if (mode === "group") {
    return (
      <div>
        <style>{NP_CARD_CSS}</style>
        <div className="np-title">{data.committee_full_name || committee}</div>
        {GroupBlock}
        <hr className="np-divider" />
        <p className="np-body" style={{ color: "var(--muted)" }}>Select a meeting to see its agenda and documents.</p>
      </div>
    );
  }

  // Meeting view: this meeting's summary — topics, debates, voting outcomes.
  // (The group introduction belongs to the group view, not here.)
  const ms = data.meeting_summary || {};
  const topics = ms.topics && ms.topics.length ? ms.topics : (data.agenda_items || []);
  const debates = ms.debates || [];
  const outcomes = ms.voting_outcomes && ms.voting_outcomes.length
    ? ms.voting_outcomes : (data.ballot_results || []);
  // Defensive: never surface a .zip link even if an older profile listed one.
  const docs = (data.documents || []).filter(d => !/\.zip$/i.test(String(d)));

  return (
    <div>
      <style>{NP_CARD_CSS}</style>
      <div className="np-status-row">
        <span className="np-num">{committee} · {date}</span>
        {data.meeting_type && <span className="np-badge" style={{ background: "var(--accent-soft)", color: "var(--accent-2)" }}>{data.meeting_type}</span>}
      </div>
      <div className="np-title">{data.committee_full_name || committee}</div>

      <div className="np-sec-lbl">Topics</div>
      {topics.length ? <Bullets items={topics} /> : <div className="np-body">—</div>}

      <hr className="np-divider" />
      <div className="np-sec-lbl">Debates &amp; Discussion</div>
      {debates.length
        ? <Bullets items={debates} />
        : <div className="np-body" style={{ color: "var(--muted)" }}>No minutes on file yet.</div>}

      <hr className="np-divider" />
      <div className="np-sec-lbl">Voting Outcomes</div>
      {outcomes.length
        ? <div className="np-tl">
            {outcomes.map((o, i) => (
              <div key={i} className="np-tl-row">
                <div className="np-tl-dot" />
                <span className="np-tl-date">
                  {(o.item || "—").split(" ").map((w, j, arr) => (
                    <React.Fragment key={j}>{w}{j < arr.length - 1 ? <br/> : null}</React.Fragment>
                  ))}
                </span>
                <span className="np-tl-ev">
                  {o.motion || ""}
                  {o.result ? <b> — {o.result}</b> : ""}
                  {o.for != null ? ` (${o.for}-${o.against}-${o.abstain || 0})` : ""}
                </span>
              </div>
            ))}
          </div>
        : <div className="np-body">—</div>}

      <hr className="np-divider" />
      <Field label="Documents on file" value={docs.length ? String(docs.length) : "—"} />
    </div>
  );
}

// ─── "Meeting Timeline" tab (Meeting Tracks homepage, right panel) ──────────
// A vertical timeline of every ERCOT stakeholder meeting in a rolling window of
// roughly a month back to a month ahead. Top-to-bottom is past → future; each
// entry alternates to the left and right of the centre line and shows the date
// plus the meeting name, hyperlinked to that meeting's homepage on ercot.com.
//
// Data: Documents Database/ERCOT.STKHDR.MEETS/_timeline.json, written by
// `Database Codes/download_STKHDR_Meets/gen_stkhdr_timeline.py` (step 7b of the
// daily routine). The browser cannot scrape ercot.com, so the feed is the only
// source — nothing here falls back to the per-committee manifests.
const TIMELINE_FEED = "/Power.Talks/Documents%20Database/ERCOT.STKHDR.MEETS/_timeline.json";
const REPORT_INDEX = "/Power.Talks/Documents%20Database/ERCOT.STKHDR.MEETS/_reports.json";

const MTL_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
                    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MTL_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// "2026-10-28" → "Wed, Oct 28". Parsed as local noon so the weekday never
// slips a day from a UTC-midnight timestamp.
function mtlDate(iso) {
  const p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  if (!p) return iso || "—";
  const d = new Date(+p[1], +p[2] - 1, +p[3], 12);
  return `${MTL_DAYS[d.getDay()]}, ${MTL_MONTHS[d.getMonth()]} ${+p[3]}`;
}

// "2026-09-19" → "Sep 19" (for the window range line, where the weekday is noise).
function mtlShort(iso) {
  const p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  return p ? `${MTL_MONTHS[+p[2] - 1]} ${+p[3]}` : (iso || "—");
}

function MeetingTimelinesCard({ onReportClick }) {
  const [feed, setFeed] = React.useState(null);
  const [reports, setReports] = React.useState(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState(null);

  React.useEffect(() => {
    setLoading(true); setError(null); setFeed(null);
    fetch(TIMELINE_FEED, { cache: "no-store" })
      .then(r => r.ok ? r.json() : Promise.reject(`HTTP ${r.status}`))
      .then(d => { setFeed(d); setLoading(false); })
      .catch(e => { setError(String(e)); setLoading(false); });
  }, []);

  // The reports that exist, keyed "<CMTE> <DATE>". Written by
  // run_meeting_reports.py at 7:30 PM. Failing to load it is not an error:
  // every meeting then falls back to its ercot.com page, which is where the
  // link used to go anyway.
  React.useEffect(() => {
    fetch(REPORT_INDEX, { cache: "no-store" })
      .then(r => r.ok ? r.json() : Promise.reject())
      .then(d => {
        const have = {};
        (d.reports || []).forEach(r => { have[`${r.committee} ${r.date}`] = r; });
        setReports(have);
      })
      .catch(() => setReports({}));
  }, []);

  const note = (txt) => (
    <div style={{ padding: "16px 0", color: "var(--muted)", fontFamily: "var(--mono)", fontSize: 11, lineHeight: 1.6 }}>{txt}</div>
  );

  if (loading) return note("Loading meeting timeline…");
  if (error) {
    const low = error.toLowerCase();
    return note(
      low.includes("failed to fetch") || low.includes("networkerror")
        ? "No timeline loaded — open via http://localhost, not file://."
        : error.includes("404")
        ? "Timeline not generated yet. Run gen_stkhdr_timeline.py (or the daily routine)."
        : `Could not load the timeline. (${error})`
    );
  }
  if (!feed) return null;

  const meetings = feed.meetings || [];
  if (!meetings.length) return note("No stakeholder meetings scheduled in this window.");

  // The flip from past to upcoming — where the "today" marker is drawn.
  const todayAt = meetings.findIndex(m => !m.past);

  return (
    <div>
      <style>{`
        .mtl-hd { display:flex; align-items:baseline; gap:8px; margin-bottom:2px; }
        .mtl-hd-t { font-family:var(--mono); font-size:10px; letter-spacing:.12em; text-transform:uppercase; color:var(--accent-2); font-weight:600; }
        .mtl-hd-n { font-family:var(--mono); font-size:9.5px; color:var(--muted); margin-left:auto; }
        .mtl-range { font-size:11px; color:var(--muted); margin:0 0 12px; }

        .mtl { position:relative; padding:2px 0 6px; }
        .mtl::before {
          content:""; position:absolute; left:50%; top:0; bottom:0;
          width:2px; margin-left:-1px; border-radius:2px;
          background:linear-gradient(180deg, var(--rule-2), var(--accent) 50%, var(--rule-2));
        }
        .mtl-row { position:relative; display:block; padding:5px 0; min-height:34px; }
        .mtl-cell { width:50%; box-sizing:border-box; }
        .mtl-row.is-l .mtl-cell { padding-right:16px; text-align:right; }
        .mtl-row.is-r .mtl-cell { padding-left:16px; text-align:left; margin-left:50%; }
        .mtl-dot {
          position:absolute; left:50%; top:11px; transform:translateX(-50%);
          width:9px; height:9px; border-radius:50%; z-index:1;
          border:2px solid var(--accent); background:var(--panel);
        }
        .mtl-row.is-past .mtl-dot { border-color:var(--rule-2); }
        .mtl-row.is-next .mtl-dot { background:var(--accent); box-shadow:0 0 0 3px color-mix(in oklab, var(--accent), transparent 82%); }
        .mtl-date { font-family:var(--mono); font-size:9.5px; letter-spacing:.03em; color:var(--muted); white-space:nowrap; }
        .mtl-row.is-past .mtl-date { opacity:.75; }
        .mtl-name { font-size:11.5px; line-height:1.35; margin-top:1px; }
        /* The button that opens a report and the anchor that goes to ercot.com
           are styled together everywhere, so the colour keeps meaning only
           when the meeting happened: upcoming terracotta, past dark grey. */
        .mtl-rep { background:none; border:0; padding:0; font:inherit; text-align:inherit; cursor:pointer; }
        .mtl-name a, .mtl-name .mtl-rep { color:var(--accent-2); text-decoration:none; border-bottom:1px solid transparent; }
        .mtl-name a:hover, .mtl-name .mtl-rep:hover { color:var(--accent); border-bottom-color:var(--accent); }
        .mtl-row.is-past .mtl-name a, .mtl-row.is-past .mtl-name .mtl-rep { color:var(--ink-2); }
        .mtl-row.is-past .mtl-name a:hover, .mtl-row.is-past .mtl-name .mtl-rep:hover { color:var(--accent); border-bottom-color:var(--accent); }
        .mtl-rep-dot { margin-left:4px; font-size:13px; line-height:1; opacity:.75; }

        .mtl-today { position:relative; padding:7px 0; text-align:center; }
        .mtl-today::before { content:""; position:absolute; left:0; right:0; top:50%; border-top:1px dashed var(--accent); opacity:.5; }
        .mtl-today span {
          position:relative; display:inline-block;
          font-family:var(--mono); font-size:9px; letter-spacing:.14em; font-weight:600;
          text-transform:uppercase; color:var(--accent-2);
          background:var(--panel); padding:0 8px;
        }
      `}</style>

      {/* The tab button already says "Meeting Timeline" — this header carries
          the window, not a second copy of the title. */}
      <div className="mtl-hd">
        <span className="mtl-hd-t">{mtlShort(feed.from)} – {mtlShort(feed.to)}</span>
        <span className="mtl-hd-n">{meetings.length} meeting{meetings.length === 1 ? "" : "s"}</span>
      </div>
      <p className="mtl-range">Stakeholder meetings · past above, upcoming below</p>

      <div className="mtl">
        {meetings.map((m, i) => (
          <React.Fragment key={`${m.date}-${m.committee}-${m.name}`}>
            {i === todayAt && <div className="mtl-today"><span>Today · {mtlDate(feed.today)}</span></div>}
            <div className={`mtl-row ${i % 2 === 0 ? "is-l" : "is-r"} ${m.past ? "is-past" : ""} ${i === todayAt ? "is-next" : ""}`}>
              <div className="mtl-dot" />
              <div className="mtl-cell">
                <div className="mtl-date">{mtlDate(m.date)}</div>
                <div className="mtl-name">
                  {reports && reports[`${m.committee} ${m.date}`] ? (
                    <button className="mtl-rep"
                      title={`${m.committee_full_name || m.committee} — open the meeting report`}
                      onClick={() => onReportClick && onReportClick(m.committee, m.date)}>
                      {m.name}
                      <span className="mtl-rep-dot" aria-hidden="true">•</span>
                    </button>
                  ) : (
                    <a href={m.url} target="_blank" rel="noopener noreferrer"
                       title={`${m.committee_full_name || m.committee} — open the meeting homepage on ercot.com`}>
                      {m.name}
                    </a>
                  )}
                </div>
              </div>
            </div>
          </React.Fragment>
        ))}
        {todayAt === -1 && <div className="mtl-today"><span>Today · {mtlDate(feed.today)}</span></div>}
      </div>
    </div>
  );
}

const ERCOT_HOME_ARTIFACTS = [
  {
    id: "ercot-a1",
    title: "ERCOT major milestones timeline",
    desc: "Generate a historical timeline of ERCOT's major milestones since its founding — from deregulation and market launch through nodal transition, Winter Storm Uri, and the RTC-B era.",
    icon: "Clock",
    tag: "History"
  },
  {
    id: "ercot-a2",
    title: "ERCOT stakeholder process org chart",
    desc: "Show the current ERCOT stakeholder process organization chart — working groups, subcommittees, TAC, and Board.",
    icon: "Share",
    tag: "Visual"
  },
];

// Artifacts hidden on Paper Trails *category* homepages only. The item-rule
// homepage (an issue is selected) and every other section keep the full
// ARTIFACTS list from window.DATA.
const CATEGORY_HIDDEN_ARTIFACT_IDS = ["a2", "a5", "a7", "a8"];

// Stats Illustrator keeps only these two artifacts (order follows DATA).
const STATS_HOME_ARTIFACT_IDS = ["a3", "a7"];

// Gallery (landing and with a chart open) keeps only these three artifacts
// (order follows DATA): briefing note, slide outline, tweet thread.
const GALLERY_ARTIFACT_IDS = ["a3", "a6", "a7"];

// Shown under "Chart details" when a Gallery chart is open in the content
// window. The source record is read live from html/api/gallery.php (MySQL
// `gallery`), the same endpoint the Gallery page itself uses — the panel never
// caches, so a nightly re-extraction is reflected on the next click.
// Formatting mirrors RuleProfileCard (shared NP_CARD_CSS): mono id, serif
// title, mono field labels, em-dash fallbacks for anything missing.
function GalleryChartCard({ chartId }) {
  const [chart, setChart] = React.useState(null);
  const [state, setState] = React.useState("loading");

  React.useEffect(() => {
    if (!chartId) { setChart(null); setState("idle"); return; }
    let live = true;
    setState("loading");
    fetch(`/Power.Talks/html/api/gallery.php?action=chart&chart_id=${encodeURIComponent(chartId)}`, { cache: "no-store" })
      .then(r => r.ok ? r.json() : Promise.reject("HTTP " + r.status))
      .then(d => {
        if (!live) return;
        if (d && d.error) { setChart(null); setState("error"); return; }
        setChart(d.chart || null); setState("ready");
      })
      .catch(() => { if (live) setState("error"); });
    return () => { live = false; };
  }, [chartId]);

  const Field = ({ label, value }) => (
    <div style={{ marginBottom: 10 }}>
      <div style={{ fontFamily: "var(--mono)", fontSize: "9.5px", letterSpacing: ".1em", textTransform: "uppercase", color: "var(--muted)", marginBottom: 3 }}>{label}</div>
      <div style={{ fontSize: "12.5px", color: "var(--ink-2)", lineHeight: 1.4, wordBreak: "break-word" }}>{value || "—"}</div>
    </div>
  );

  if (!chartId) return null;
  if (state === "loading") return <p className="pt-runs-note">Loading chart details…</p>;
  if (state === "error" || !chart) {
    return <p className="pt-runs-note">Couldn't read the record for {chartId}. Is WAMP serving html/api/gallery.php?</p>;
  }

  const meeting = chart.group_name
    && (chart.group_name !== chart.doc_group
        ? `${chart.group_name} (${chart.doc_group})`
        : chart.doc_group);

  return (
    <div>
      <style>{NP_CARD_CSS}</style>
      <div className="np-status-row">
        <span className="np-num">{chart.chart_id}</span>
        <span className="np-badge" style={{ background: "var(--accent-soft)", color: "var(--accent-2)" }}>
          {(chart.doc_type || "doc").toUpperCase()}
        </span>
      </div>
      <div className="np-title">{chart.chart_title || "(untitled chart)"}</div>

      {/* The document name downloads the source PDF rather than opening it:
          `download` makes the browser save it to the local download folder,
          which is what a chart is usually wanted for — the slide behind it.
          When the file is no longer on disk the name stays plain text. */}
      <Field label="Document" value={!chart.doc_name ? null
        : chart.doc_exists && chart.doc_url
        ? <a className="np-dl" href={chart.doc_url} download={chart.doc_name}
             title={`Download ${chart.doc_name}`}>
            {chart.doc_name}<span className="np-dl-arrow"> &#8595;</span>
          </a>
        : <span title="no longer under Documents Database/ERCOT.STKHDR.MEETS">
            {chart.doc_name}
          </span>} />
      <Field label="Page Number" value={chart.page_num} />
      <Field label="Chart # in Document" value={chart.sequence_id} />
      <Field label="Meeting" value={meeting} />
      <Field label="Meeting Date" value={chart.doc_time} />
      <Field label="Image File" value={chart.image_exists
        ? <a href={chart.image_url} target="_blank" rel="noreferrer"
             style={{ color: "var(--accent-2)", fontFamily: "var(--mono)", fontSize: "11.5px" }}>
            {chart.chart_id}.png
          </a>
        : <span style={{ color: "var(--muted)" }}>missing from Documents Database/GALLERY</span>} />
      <Field label="Indexed" value={chart.record_timestamp} />

      <hr className="np-divider" />
      <div className="np-sec-lbl">Keywords</div>
      {(chart.keywords || []).length > 0
        ? <div>{chart.keywords.map(k => (
            <span key={k.keyword_id} className="np-reason-chip"
                  title={[k.category, k.source === "ai"
                            ? "assigned by the model from the page text"
                            : k.matched_in && `matched in: ${k.matched_in}`]
                           .filter(Boolean).join(" · ")}>{k.keyword}</span>
          ))}</div>
        : <div className="np-body">—</div>}
    </div>
  );
}

// Shown under "For the talk" when a Meeting Tracks document is open. The
// Meeting Tracks counterpart of DocumentProfileCard: who stood up with this
// document, and which meeting they stood up at.
//
// Everything comes from the meeting Profile.json — `document_reports` for the
// per-document sponsor/company (written by gen_stkhdr_doc_summaries.py), and
// the profile's own header for the meeting name and time. One fetch, the same
// file the content window reads.
function MeetingDocProfileCard({ doc }) {
  const committee = doc && doc.committee, date = doc && doc.date, file = doc && doc.file;
  const [prof, setProf] = React.useState(null);
  const [state, setState] = React.useState("loading");

  React.useEffect(() => {
    if (!committee || !date || !file) { setProf(null); setState("idle"); return; }
    let live = true;
    setProf(null); setState("loading");
    const base = "/Power.Talks/Documents%20Database/ERCOT.STKHDR.MEETS";
    const url = `${base}/${encodeURIComponent(committee)}/${encodeURIComponent(date)}`
      + `/Quick%20runs/${encodeURIComponent(committee + "-" + date)}%20Profile.json`;
    fetch(url, { cache: "no-store" })
      .then(r => r.ok ? r.json() : Promise.reject(`HTTP ${r.status}`))
      .then(d => { if (!live) return; setProf(d || null); setState("ready"); })
      .catch(e => { if (live) { setState(String(e).toLowerCase().includes("failed to fetch") ? "offline" : "error"); } });
    return () => { live = false; };
  }, [committee, date, file]);

  const Field = ({ label, value }) => (
    <div style={{ marginBottom: 10 }}>
      <div style={{ fontFamily: "var(--mono)", fontSize: "9.5px", letterSpacing: ".1em", textTransform: "uppercase", color: "var(--muted)", marginBottom: 3 }}>{label}</div>
      <div style={{ fontSize: "12.5px", color: "var(--ink-2)", lineHeight: 1.45, wordBreak: "break-word" }}>{value || "—"}</div>
    </div>
  );

  if (!doc) return null;
  if (state === "loading") return <p className="pt-runs-note">Loading document details…</p>;
  if (state === "offline") {
    return <p className="pt-runs-note">Not loaded — open via <span style={{ color: "var(--accent-2)" }}>http://localhost</span>, not file://.</p>;
  }

  const report = ((prof && prof.document_reports) || []).find(e => e && e.file === file) || null;
  const title = (report && report.title)
    || String(file || "").replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
  const meeting = (prof && prof.committee_full_name)
    ? `${prof.committee_full_name} (${committee})`
    : committee;
  // "Meeting time" is the meeting's own slot. The daily calendar log only
  // started in Nov 2026, so the clock time is known for recent meetings and
  // absent for the archive — the long-form date carries the rest.
  let when = date;
  try {
    const d = new Date(date + "T12:00:00");
    if (!isNaN(d)) {
      when = d.toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" });
    }
  } catch (e) { /* keep the ISO date */ }
  if (prof && prof.meeting_time) when = `${when} · ${prof.meeting_time}`;
  if (prof && prof.meeting_type) when = `${when} (${prof.meeting_type})`;

  return (
    <div>
      <style>{NP_CARD_CSS}</style>
      <div className="np-status-row">
        <span className="np-num">{committee}</span>
        <span className="np-badge" style={{ background: "var(--accent-soft)", color: "var(--accent-2)" }}>
          {((report && report.doc_type) || "DOCUMENT").toUpperCase()}
        </span>
      </div>
      <div className="np-title">{title}</div>

      <Field label="Sponsor" value={report && report.sponsor} />
      <Field label="Company" value={report && report.company} />
      <Field label="Stakeholder Meeting" value={meeting} />
      <Field label="Meeting Time" value={when} />

      {!report && state === "ready" && (
        <div className="pt-runs-note" style={{ marginTop: 4 }}>
          No per-document report yet for this file. Run
          <span style={{ color: "var(--accent-2)" }}> gen_stkhdr_doc_summaries.py {committee} {date} --ai</span>.
        </div>
      )}
      {report && !report.sponsor && !report.company && (
        <div className="pt-runs-note" style={{ marginTop: 4 }}>
          Sponsor and company are read out of the document itself — this one
          names neither, or has not been read yet.
        </div>
      )}
    </div>
  );
}

// ── Available Charting Topics (Stats Illustrator only) ──────────────────────
// The list is NOT written here. It comes from html/api/chart_topics.json, which
// Database Codes/gen_chart_topics.py writes in the same run that produces
// "Design Documents/Chart Topics.md" — one editorial source, measured weekly.
// Two hand-kept copies of ~70 topics would diverge inside a week.
//
// A topic's status is a measurement, not a label. Those that cannot be charted
// stay listed and disabled rather than filtered out — a topic greying over is
// how a broken ingest path gets noticed, and hiding it is how it stays broken.
//
// STALE and QUIET are both empty windows and mean opposite things, so only one
// of them disables the topic:
//   STALE — a report on a schedule that has stopped arriving. Broken; disabled.
//   QUIET — an event-driven report (a price correction posts a handful of times
//           a year) that holds history but had no event in the window. Working
//           as intended, and its table is perfectly chartable, so it stays
//           clickable. Lumping it in with STALE greyed out good data and buried
//           the real breakages among the merely dormant.
const CHART_TOPICS_URL = "/Power.Talks/html/api/chart_topics.json";

const CT_DOT = { ready: "var(--ok)", partial: "var(--warn)",
                 quiet: "var(--ink-2)",          // live, just idle
                 stale: "var(--muted)", missing: "var(--muted)" };

function ChartTopicsCard({ onPick }) {
  const [cat, setCat] = React.useState(null);
  const [state, setState] = React.useState("loading");
  const [err, setErr] = React.useState("");
  const [q, setQ] = React.useState("");
  const [open, setOpen] = React.useState({});

  React.useEffect(() => {
    let live = true;
    fetch(CHART_TOPICS_URL, { cache: "no-store" })
      .then(r => r.ok ? r.json() : Promise.reject("HTTP " + r.status))
      .then(j => {
        if (!live) return;
        setCat(j); setState("ready");
        const first = (j.categories || [])[0];
        if (first) setOpen({ [first.name]: true });
      })
      .catch(e => { if (live) { setErr(String(e)); setState("error"); } });
    return () => { live = false; };
  }, []);

  const CSS = `
    .pt-ct-hd { font-size: 13px; font-weight: 600; color: var(--ink); margin-bottom: 2px; }
    .pt-ct-prov { font-family: var(--mono); font-size: 10px; color: var(--muted); margin-bottom: 10px; }
    .pt-ct-find { width: 100%; font-family: inherit; font-size: 12px; color: var(--ink);
      background: var(--bg); border: 1px solid var(--rule); border-radius: 8px;
      padding: 6px 9px; margin-bottom: 10px; }
    .pt-ct-cat { width: 100%; display: flex; align-items: center; gap: 7px; cursor: pointer;
      background: none; border: 0; border-top: 1px solid var(--rule); padding: 8px 2px;
      font-family: var(--mono); font-size: 10.5px; letter-spacing: .06em;
      text-transform: uppercase; color: var(--ink-2); text-align: left; }
    .pt-ct-cat:hover { color: var(--ink); }
    .pt-ct-n { margin-left: auto; font-size: 10px; color: var(--muted);
      background: var(--bg-2); border-radius: 999px; padding: 1px 7px; }
    .pt-ct-chev { color: var(--muted); font-size: 9px; width: 9px; }
    .pt-ct-topic { width: 100%; text-align: left; cursor: pointer; display: block;
      background: var(--bg); border: 1px solid var(--rule); border-radius: 9px;
      padding: 8px 10px; margin: 0 0 6px; }
    .pt-ct-topic:hover { border-color: var(--accent-2); background: var(--accent-soft); }
    .pt-ct-topic[disabled] { cursor: default; opacity: .55; }
    .pt-ct-topic[disabled]:hover { border-color: var(--rule); background: var(--bg); }
    .pt-ct-t { font-size: 12.5px; color: var(--ink); line-height: 1.35; }
    .pt-ct-m { display: flex; align-items: center; gap: 6px; margin-top: 4px;
      font-family: var(--mono); font-size: 9.5px; color: var(--muted); }
    .pt-ct-sw { width: 7px; height: 7px; border-radius: 999px; flex: 0 0 auto; }
    .pt-ct-note { font-size: 10.5px; color: var(--muted); margin-top: 3px; font-style: italic; }
    .pt-ct-none { font-size: 12px; color: var(--muted); padding: 14px 2px; }
  `;

  if (state === "loading") return <div className="pt-ct-none">Loading charting topics…</div>;
  if (state === "error") {
    return (
      <div>
        <style>{CSS}</style>
        <div className="pt-ct-hd">Available Charting Topics</div>
        <div className="pt-ct-none">
          The catalogue isn't built yet ({err}).<br />
          Run <code>py -3 "Database Codes/gen_chart_topics.py"</code> — it writes both the
          document and this list.
        </div>
      </div>
    );
  }

  const needle = q.trim().toLowerCase();
  const match = t => !needle
    || t.title.toLowerCase().indexOf(needle) >= 0
    || (t.category || "").toLowerCase().indexOf(needle) >= 0
    || (t.tables || []).join(" ").toLowerCase().indexOf(needle) >= 0;

  const cats = (cat.categories || [])
    .map(c => ({ ...c, topics: c.topics.filter(match) }))
    .filter(c => c.topics.length);
  const when = String(cat.generated_at || "").slice(0, 10);

  return (
    <div>
      <style>{CSS}</style>
      <div className="pt-ct-hd">Available Charting Topics</div>
      <div className="pt-ct-prov">
        {cat.topic_count} topics · measured {when} over {cat.window_days} days
      </div>
      <input className="pt-ct-find" type="text" value={q} placeholder="Filter topics, categories, tables…"
             onChange={e => setQ(e.target.value)} />

      {!cats.length && <div className="pt-ct-none">Nothing matches "{q}".</div>}

      {cats.map(c => {
        const isOpen = needle ? true : Boolean(open[c.name]);
        return (
          <div key={c.name}>
            <button className="pt-ct-cat" onClick={() => setOpen(p => ({ ...p, [c.name]: !p[c.name] }))}>
              <span className="pt-ct-chev">{isOpen ? "▾" : "▸"}</span>
              {c.name}
              <span className="pt-ct-n">{c.topics.length}</span>
            </button>
            {isOpen && c.topics.map(t => {
              const dead = t.status === "stale" || t.status === "missing";
              const quiet = t.status === "quiet";
              const pct = t.fill == null ? null : Math.round(t.fill * 100);
              return (
                <button key={t.id} className="pt-ct-topic" disabled={dead}
                        title={dead
                          ? "Nothing arrived in the last " + cat.window_days + " days and this report publishes on a schedule — its ingest has stopped"
                          : quiet
                          ? "Posted only when ERCOT issues the event, and none fell in the last " + cat.window_days + " days. The table still holds history — chartable"
                          : "Open chart options"}
                        onClick={() => { if (!dead && onPick) onPick(t); }}>
                  <div className="pt-ct-t">{t.title}</div>
                  <div className="pt-ct-m">
                    <span className="pt-ct-sw" style={{ background: CT_DOT[t.status] || "var(--muted)" }} />
                    {(t.sources || []).map(x => x.stem).join(", ")}
                    {t.status === "partial" && pct != null ? " · thin, " + pct + "% of intervals" : ""}
                    {dead ? " · no recent rows" : ""}
                    {quiet ? " · no event since " + (t.last || "—") : ""}
                  </div>
                  {t.note && <div className="pt-ct-note">{t.note}</div>}
                </button>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

function RightPanel({ open, onClose, onRunPrompt, onArtifactClick, onChartTopic, onReportClick, context }) {
  const { SUGGESTED_RUNS, ARTIFACTS } = window.DATA;
  const [tab, setTab] = React.useState("runs"); // runs | artifacts | profile

  const ctx = context || {};
  const hasNprr = Boolean(ctx.nprr);
  const hasCopmgrr = Boolean(ctx.copmgrr);
  const hasPgrr = Boolean(ctx.pgrr);
  const hasScr = Boolean(ctx.scr);
  const hasNogrr = Boolean(ctx.nogrr);
  const hasRmgrr = Boolean(ctx.rmgrr);
  const isErcotHome = ctx.section === "market-home";
  const isStatsHome = ctx.section === "stats-illustrated";
  // Gallery: a chart is open (its source record fills the panel) vs. the
  // keyword-search landing (nothing selected yet — artifacts only).
  const hasGalleryChart = ctx.section === "gallery" && Boolean(ctx.galleryChart);
  const isGalleryLanding = ctx.section === "gallery" && !hasGalleryChart;
  const isMeetingTracks = ctx.section === "meeting-tracks";
  // A Meeting Tracks group/item homepage is open (vs the tree landing view).
  const isMeetingGroup = isMeetingTracks && Boolean(ctx.meetingGroup || ctx.meetingDoc);
  // The Meeting Tracks tree landing (no group selected) — behaves like ERCOT home.
  const onMeetingTree = isMeetingTracks && !isMeetingGroup;

  const hasIssue = hasNprr || hasCopmgrr || hasPgrr || hasScr || hasNogrr || hasRmgrr;
  const isCategoryHome = ctx.section === "paper-trails" && Boolean(ctx.code) && !hasIssue;

  // Trimmed artifact set on: the Paper Trails category homepage and the Meeting
  // Tracks tree landing. Full ARTIFACTS (the Market Rules setting) on the
  // item-rule homepage, the Meeting Tracks group/item homepage, and elsewhere.
  // ERCOT home has its own list.
  const allArtifacts = ARTIFACTS || [];
  const activeArtifacts = isErcotHome
    ? ERCOT_HOME_ARTIFACTS
    : isStatsHome
    ? allArtifacts.filter(a => STATS_HOME_ARTIFACT_IDS.includes(a.id))
    : ctx.section === "gallery"
    ? allArtifacts.filter(a => GALLERY_ARTIFACT_IDS.includes(a.id))
    : (isCategoryHome || onMeetingTree)
    ? allArtifacts.filter(a => !CATEGORY_HIDDEN_ARTIFACT_IDS.includes(a.id))
    : allArtifacts;

  React.useEffect(() => {
    if (hasIssue) setTab("runs");
  }, [ctx.nprr, ctx.copmgrr, ctx.pgrr, ctx.scr, ctx.nogrr, ctx.rmgrr]);

  // ERCOT home, Stats Illustrator and Meeting Tracks have no "For the talk"
  // tab. Stats Illustrator opens on its own "Charting Topics" tab — the
  // catalogue is what the page is for, and the dashboard beside it already
  // stands on its own; ERCOT home and the Gallery landing fall back to
  // Artifacts. Meeting Tracks keeps "Meeting Timeline" and "Artifacts" the
  // whole way down: the timeline is the list being worked through, and the
  // report page carries what the panel used to say about a meeting.
  React.useEffect(() => {
    if (isMeetingTracks) setTab("timeline");
    else if (isStatsHome) setTab("topics");
    else if (isErcotHome || isGalleryLanding) setTab("artifacts");
  }, [isErcotHome, onMeetingTree, isStatsHome, isGalleryLanding]);

  // Opening a Gallery chart brings its source record to the front.
  React.useEffect(() => {
    if (hasGalleryChart) setTab("runs");
  }, [hasGalleryChart, ctx.galleryChart]);

  // "Meeting Timeline" exists only on the Meeting Tracks tree landing — leaving
  // it (to a group, or another section) must not strand the panel on an empty tab.
  React.useEffect(() => {
    if (tab === "timeline" && !isMeetingTracks) setTab("artifacts");
    if (tab === "topics" && !isStatsHome) setTab("artifacts");
    if (tab === "runs" && isMeetingTracks) setTab("timeline");
  }, [tab, isMeetingTracks, isStatsHome]);

  // Default back to "For the talk" whenever a category homepage becomes the
  // active context (navigating between categories or back from an issue).
  React.useEffect(() => {
    if (isCategoryHome) setTab("runs");
  }, [isCategoryHome, ctx.code]);

  return (
    <aside className={`pt-right ${open ? "is-open" : ""}`} aria-hidden={!open}>
      <style>{`
        .pt-right {
          grid-area: right;
          width: 360px;
          background: var(--panel);
          border-left: 1px solid var(--rule);
          display: flex; flex-direction: column;
          transition: width .28s cubic-bezier(.3,.7,.2,1), transform .28s;
          overflow: hidden;
        }
        .pt-right:not(.is-open) {
          width: 0;
          border-left-width: 0;
          pointer-events: none;
        }
        .pt-right-head {
          height: 52px; flex: 0 0 auto;
          padding: 0 14px 0 18px;
          border-bottom: 1px solid var(--rule);
          display: flex; align-items: center; gap: 10px;
        }
        .pt-right-title {
          font-family: var(--serif); font-size: 18px; color: var(--ink);
          letter-spacing: -.01em;
        }
        .pt-right-close {
          margin-left: auto;
          width: 32px; height: 32px; border-radius: 8px;
          display: grid; place-items: center;
          color: var(--muted);
        }
        .pt-right-close:hover { background: var(--bg-2); color: var(--ink); }

        .pt-right-tabs {
          display: flex; gap: 2px;
          padding: 10px 14px 0;
        }
        .pt-right-tab {
          padding: 6px 12px; border-radius: 8px;
          font-size: 12.5px; color: var(--muted);
        }
        .pt-right-tab.is-on {
          background: var(--bg-2); color: var(--ink);
        }

        .pt-right-scroll { flex: 1; overflow-y: auto; padding: 14px; }

        .pt-runs-note {
          font-size: 12px; color: var(--muted); margin: 0 0 12px;
          display: flex; align-items: center; gap: 8px;
        }
        .pt-runs-note::before {
          content: ""; width: 6px; height: 6px; background: var(--ok); border-radius: 999px;
          box-shadow: 0 0 0 3px color-mix(in oklab, var(--ok), transparent 80%);
        }

        .pt-run {
          border: 1px solid var(--rule);
          border-radius: 12px;
          padding: 14px;
          margin-bottom: 10px;
          background: var(--bg);
          cursor: pointer;
          transition: border-color .15s, transform .1s, box-shadow .15s;
        }
        .pt-run:hover {
          border-color: var(--accent);
          transform: translateY(-1px);
          box-shadow: var(--shadow-2);
        }
        .pt-run-tag {
          font-family: var(--mono); font-size: 10px; letter-spacing: .14em;
          color: var(--accent-2); font-weight: 600;
        }
        .pt-run-title {
          font-size: 14px; font-weight: 600; color: var(--ink);
          margin: 4px 0 4px;
        }
        .pt-run-desc {
          font-size: 12.5px; color: var(--ink-2); line-height: 1.5;
        }
        .pt-run-foot {
          display: flex; align-items: center; gap: 8px;
          margin-top: 10px;
          font-family: var(--mono); font-size: 10px; color: var(--muted);
          letter-spacing: .03em;
        }

        .pt-artifact {
          display: flex; align-items: flex-start; gap: 12px;
          padding: 12px; border-radius: 10px;
          border: 1px solid var(--rule);
          background: var(--bg);
          margin-bottom: 8px;
          cursor: pointer;
          transition: border-color .15s, transform .1s, box-shadow .15s;
        }
        .pt-artifact:hover {
          border-color: var(--accent);
          transform: translateY(-1px);
          box-shadow: var(--shadow-2);
        }
        .pt-artifact-ico {
          width: 32px; height: 32px; border-radius: 8px; flex-shrink: 0;
          background: var(--accent-soft); color: var(--accent-2);
          display: grid; place-items: center;
        }
        .pt-artifact-body { flex: 1; min-width: 0; }
        .pt-artifact-title { font-size: 13px; font-weight: 600; color: var(--ink); margin-bottom: 3px; }
        .pt-artifact-desc  { font-size: 11.5px; color: var(--ink-2); line-height: 1.45; }
        .pt-artifact-tag {
          margin-top: 6px;
          font-family: var(--mono); font-size: 10px; letter-spacing: .1em;
          color: var(--muted); text-transform: uppercase;
        }

        .pt-right-foot {
          border-top: 1px solid var(--rule);
          padding: 12px 14px;
          display: flex; align-items: center; gap: 10px;
          background: var(--bg-2);
        }
        .pt-right-foot .txt { font-size: 12px; color: var(--ink-2); flex: 1; }
        .pt-right-foot .txt b { color: var(--ink); font-weight: 600; }
      `}</style>

      <div className="pt-right-head">
        <I.Bolt size={16} stroke="var(--accent)"/>
        <div className="pt-right-title">Quick runs</div>
        <button className="pt-right-close" onClick={onClose} aria-label="Close panel">
          <I.Close size={15}/>
        </button>
      </div>

      <div className="pt-right-tabs">
        {!isErcotHome && !isMeetingTracks && !isStatsHome && !isGalleryLanding && (
          <button
            className={`pt-right-tab ${tab === "runs" ? "is-on" : ""}`}
            onClick={() => setTab("runs")}
          >{hasGalleryChart ? "Chart details" : "For the talk"}</button>
        )}
        {isMeetingTracks && (
          <button
            className={`pt-right-tab ${tab === "timeline" ? "is-on" : ""}`}
            onClick={() => setTab("timeline")}
          >Meeting Timeline</button>
        )}
        {isStatsHome && (
          <button
            className={`pt-right-tab ${tab === "topics" ? "is-on" : ""}`}
            onClick={() => setTab("topics")}
          >Charting Topics</button>
        )}
        <button
          className={`pt-right-tab ${tab === "artifacts" ? "is-on" : ""}`}
          onClick={() => setTab("artifacts")}
        >Artifacts</button>
      </div>

      <div className="pt-right-scroll">
        {/* Meeting Tracks homepage (tree landing) — its own tab, kept separate
            from the Artifacts list. */}
        {tab === "timeline" && isMeetingTracks && <MeetingTimelinesCard onReportClick={onReportClick} />}

        {/* No "For the talk" anywhere in Meeting Tracks, so the meetingDoc and
            isMeetingGroup branches below cannot be reached from there; they are
            kept as the shape of the tab, not as live paths. */}
        {tab === "runs" && !isErcotHome && !isMeetingTracks && !isStatsHome && !isGalleryLanding && (
          hasGalleryChart
            ? <GalleryChartCard chartId={ctx.galleryChart} />
            : ctx.meetingDoc
            ? <MeetingDocProfileCard doc={ctx.meetingDoc} />
            : isMeetingGroup
            ? <MeetingProfileCard committee={ctx.meetingGroup} date={ctx.meetingDate} />
            : ctx.ruleDoc
            ? <DocumentProfileCard doc={ctx.ruleDoc} />
            : hasNprr
            ? <RuleProfileCard cat="NPRR" num={ctx.nprr} />
            : hasCopmgrr
            ? <RuleProfileCard cat="COPMGRR" num={ctx.copmgrr} />
            : hasPgrr
            ? <RuleProfileCard cat="PGRR" num={ctx.pgrr} />
            : hasScr
            ? <RuleProfileCard cat="SCR" num={ctx.scr} />
            : hasNogrr
            ? <RuleProfileCard cat="NOGRR" num={ctx.nogrr} />
            : hasRmgrr
            ? <RuleProfileCard cat="RMGRR" num={ctx.rmgrr} />
            : ctx.section === "paper-trails" && ctx.code
            ? <CategoryIntroCard code={ctx.code} />
            : <>
                <p className="pt-runs-note">Suggested study runs</p>
                {(SUGGESTED_RUNS || []).map(r => (
                  <div key={r.id} className="pt-run" onClick={() => onRunPrompt(r)}>
                    <div className="pt-run-tag">{r.tag}</div>
                    <div className="pt-run-title">{r.title}</div>
                    <div className="pt-run-desc">{r.desc}</div>
                    <div className="pt-run-foot"><I.Clock size={11}/>{r.est}</div>
                  </div>
                ))}
              </>
        )}

        {/* Stats Illustrator: the chart-topic catalogue. Clicking a topic
            hands it up to the content window, which owns the options popup
            and the generated chart — the panel never fetches chart data. */}
        {tab === "topics" && isStatsHome && (
          <ChartTopicsCard onPick={t => {
            if (onChartTopic) onChartTopic({ topic: t, at: Date.now() });
          }} />
        )}

        {tab === "artifacts" && (
          <div>
            {activeArtifacts.map(a => {
              const Icon = I[a.icon] || I.Sparkle;
              return (
                <div key={a.id} className="pt-artifact" onClick={() => onArtifactClick ? onArtifactClick(a) : onRunPrompt(a)}>
                  <div className="pt-artifact-ico"><Icon size={16}/></div>
                  <div className="pt-artifact-body">
                    <div className="pt-artifact-title">{a.title}</div>
                    <div className="pt-artifact-desc">{a.desc}</div>
                    <div className="pt-artifact-tag">{a.tag}</div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="pt-right-foot">
        <I.Sparkle size={14} stroke="var(--accent)"/>
        <div className="txt">
          <b>Tip</b> — these refresh as your draft evolves.
        </div>
      </div>
    </aside>
  );
}

window.RightPanel = RightPanel;
