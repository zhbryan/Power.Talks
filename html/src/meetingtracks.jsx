// ERCOT stakeholder meeting process — navigable org chart with meeting records
// ── The active hierarchy ─────────────────────────────────────────────────
// GENERATED from _committees.json — the ledger committee_registry.py writes
// nightly, listing every committee this project has ever filed a meeting
// under — plus COMMITTEE_PARENT below, which is the only hand-maintained part.
//
// This was a hand-written tree until 2026-12-13, and it had drifted badly: 17
// committees with meetings on disk had no node at all (WMWG with 76 meetings,
// PLWG 107, RMTTF 107, OTWG 49, IBRWG 34, plus SSWG, BSWG, VPWG, MWG, CFSG,
// LLWG and all three board committees), while 8 nodes pointed at folders that
// no longer exist (COPS, QMWG, MCWG, RCWG, RMPTF, LFSTF, SMTF, PIPTF).
// Generating it is what stops that recurring: a committee the downloader
// starts filing gets a node on the next nightly run, and one with no parent
// recorded below lands under "Unfiled", where it is visible, rather than
// silently not existing.
//
// Parents come from ERCOT's published structure (the same source as the
// EOC_SUBS chart further down this file) and from the `parent` field that
// SUNSET_GROUPS already carries. Nothing here is guessed — a committee whose
// parent this project has no evidence for is deliberately left out of the map
// so that it surfaces under "Unfiled" and someone can file it on purpose.
const ORG_ROOT_ID = "BOARD";

// Names for the fixed spine, so the skeleton still renders if the fetch fails.
const SPINE_NAME = {
  BOARD: "ERCOT Board of Directors",
  TAC:   "Technical Advisory Committee",
  PRS:   "Protocol Revision Subcommittee",
  ROS:   "Reliability & Operations Subcommittee",
  RMS:   "Retail Market Subcommittee",
  WMS:   "Wholesale Market Subcommittee",
};

const COMMITTEE_PARENT = {
  // Board level
  // The board committees: a category peer to TAC, directly under the Board.
  TAC: "BOARD", FA: "BOARD", HR: "BOARD", TS: "BOARD",
  // The subcommittees, and the groups TAC holds directly
  PRS: "TAC", ROS: "TAC", RMS: "TAC", WMS: "TAC",
  LLWG: "TAC", CFSG: "TAC", RTCBTF: "TAC", BESTF: "TAC",
  // ROS working groups
  BSWG: "ROS", DWG: "ROS", IBRWG: "ROS", MWG: "ROS", NDSWG: "ROS",
  OTWG: "ROS", OWG: "ROS", PDCWG: "ROS", PLWG: "ROS", SPWG: "ROS",
  SSWG: "ROS", VPWG: "ROS",
  // RMS working groups and task forces
  TDTMS: "RMS", RMTTF: "RMS", TXSET: "RMS",
  // WMS working groups
  CMWG: "WMS", DSWG: "WMS", SAWG: "WMS", WMWG: "WMS",
};

// Subcommittees first and in ERCOT's own order; everything else alphabetical.
const SPINE_ORDER = ["TAC", "FA", "HR", "TS", "PRS", "ROS", "RMS", "WMS"];

// In the ledger, but not part of the ERCOT stakeholder process and so not part
// of this hierarchy. PUCT is the regulator: its open meetings are downloaded by
// their own job, and run_meeting_reports.py already skips the folder for the
// same reason.
const NOT_IN_HIERARCHY = new Set(["PUCT"]);

function buildOrgTree(committees) {
  const led = committees || {};
  // The ledger decides membership; the spine is always drawn so the page has
  // a shape even before the fetch lands.
  const wanted = new Set(Object.keys(led).filter(a => !NOT_IN_HIERARCHY.has(a)));
  Object.keys(SPINE_NAME).forEach(a => wanted.add(a));

  const byId = {};
  wanted.forEach(a => {
    byId[a] = {
      id: a,
      tag: a,
      name: (led[a] && led[a].name) || SPINE_NAME[a] || a,
      count: (led[a] && led[a].meeting_count) || 0,
      children: [],
    };
  });

  const unfiled = {
    id: "UNFILED", tag: "Unfiled", count: 0,
    name: "Unfiled — no parent recorded for these",
    children: [],
  };

  wanted.forEach(a => {
    if (a === ORG_ROOT_ID) return;
    const parent = COMMITTEE_PARENT[a];
    if (parent && byId[parent]) byId[parent].children.push(byId[a]);
    else if (SUNSET_TAGS.has(a)) return;   // already on the Sunsetted branch
    else unfiled.children.push(byId[a]);
  });

  const rank = (n) => {
    const i = SPINE_ORDER.indexOf(n.id);
    return i === -1 ? 99 : i;
  };
  const order = (list) => {
    list.sort((x, y) => (rank(x) - rank(y)) || x.name.localeCompare(y.name));
    list.forEach(n => order(n.children));
  };

  const root = byId[ORG_ROOT_ID];
  order(root.children);
  order(unfiled.children);
  if (unfiled.children.length) root.children.push(unfiled);
  return root;
}

const NODE_INFO = {
  BOARD: {
    intro: "The ERCOT Board of Directors provides independent governance and strategic oversight of ERCOT as the ISO for the Texas interconnection, serving roughly 90% of the state's electric load.",
    purpose: "Set strategic direction, ensure financial and operational accountability, and safeguard reliability across the ERCOT market.",
    points: [
      "Composed of independent directors plus representatives from each market segment (generators, REPs, municipals, cooperatives, consumers, and industrials).",
      "Approves annual budgets, major capital projects, and ERCOT's strategic plan.",
      "Reviews and acts on TAC recommendations regarding protocol revisions.",
      "Oversees ERCOT management performance and reliability metrics reported quarterly.",
      "Open-session meetings are publicly accessible; closed sessions address confidential regulatory and legal matters.",
    ],
  },
  TAC: {
    intro: "The Technical Advisory Committee is the primary stakeholder advisory body to the ERCOT Board, coordinating technical and market policy work across all four standing subcommittees.",
    purpose: "Review, prioritize, and recommend protocol revisions and market rule changes before they advance to the Board for final approval.",
    points: [
      "Meets monthly; all market participants and interested parties may attend and comment.",
      "Receives reports and voting recommendations from ROS, WMS, RMS, and PRS subcommittees.",
      "Votes on NPRRs, NOGRRs, and other revision requests; results forwarded to the Board.",
      "Establishes and sunsets task forces and working groups as business needs evolve.",
      "Publishes detailed voting records and meeting materials on the ERCOT website within 10 business days.",
    ],
  },
  ROS: {
    intro: "The Reliability and Operations Subcommittee focuses on the technical reliability of the bulk electric system, operational procedures, and compliance with NERC and ERCOT reliability standards.",
    purpose: "Develop, review, and recommend changes to operating guides, planning criteria, and reliability standards affecting the ERCOT transmission system.",
    points: [
      "Reviews NOGRRs (Nodal Operating Guide Revision Requests) and related operating guide changes.",
      "Coordinates with ERCOT operations staff on outage coordination, system protection, and disturbance analysis.",
      "Oversees working groups covering dynamics, network data, outage coordination, and system protection.",
      "Monitors NERC Reliability Standard compliance and coordinates ERCOT's regional filings.",
      "Manages inverter-based resource integration and large-load interconnection technical reviews.",
    ],
  },
  WMS: {
    intro: "The Wholesale Market Subcommittee oversees the design, performance, and rule changes for ERCOT's wholesale energy, ancillary services, and congestion revenue markets.",
    purpose: "Evaluate and recommend wholesale market rule changes that promote competitive, efficient, and reliable energy pricing across the ERCOT footprint.",
    points: [
      "Reviews market design proposals including real-time co-optimization, ancillary services, and capacity mechanisms.",
      "Oversees working groups for congestion management, market credit, demand-side resources, and supply analysis.",
      "Analyzes Potomac Economics' Independent Market Monitor reports and recommends market efficiency improvements.",
      "Considers qualification methodology updates for resources participating in ERCOT markets.",
      "Coordinates with ERCOT on seasonal market assessments and summer/winter readiness reviews.",
    ],
  },
  RMS: {
    intro: "The Retail Market Subcommittee governs the competitive retail electricity market, overseeing the rules and processes that enable customer switching, metering, and data exchange between REPs and utilities.",
    purpose: "Maintain and improve the operational framework of Texas's competitive retail market, including transaction standards, settlement processes, and consumer protections.",
    points: [
      "Reviews and recommends changes to retail market rules, Texas SET transaction standards, and ERCOT retail systems.",
      "Oversees COPS, RMPTF, TDTWG, and RCWG for commercial operations and retail process improvements.",
      "Monitors REP compliance, MarkeTrak dispute resolution trends, and switch processing performance.",
      "Coordinates major retail transitions such as Lubbock market integration and new service territory additions.",
      "Manages mass transition protocols and procedures for REP exits and customer protection events.",
    ],
  },
  PRS: {
    intro: "The Protocol Revision Subcommittee (PRS) manages the formal process for amending the ERCOT Nodal Protocols, acting as the procedural gatekeeper for all protocol revision requests submitted to ERCOT.",
    purpose: "Ensure that NPRRs and related revision requests are thoroughly reviewed, properly noticed, and voted on with full stakeholder participation before advancing to TAC.",
    points: [
      "Meets bi-weekly to triage, schedule, and vote on NPRRs, SCRs, and other protocol revision requests.",
      "Maintains the official NPRR docket, assigns revision numbers, and tracks disposition status.",
      "Publishes redlined protocol language and cost-benefit analyses for stakeholder review periods.",
      "Coordinates load forecasting, settlement metering, and planning process task forces.",
      "Manages effective dates and implementation timelines in coordination with ERCOT IT and operations.",
    ],
  },
  COPS: {
    intro: "The Commercial Operations Subcommittee handles the day-to-day commercial and settlement processes of the retail market, operating under the Retail Market Subcommittee.",
    purpose: "Oversee commercial operations between REPs, LSEs, and ERCOT, including settlements, data exchange, and dispute resolution processes.",
    points: [
      "Manages settlement timelines, invoice processes, and extracts for retail market participants.",
      "Coordinates data aggregation, unaccounted-for energy tracking, and profiling methodologies.",
      "Reviews and updates commercial protocols for REP-to-REP and REP-to-ERCOT transactions.",
      "Addresses disputes related to settlements, meter data, and transaction processing.",
      "Works with ERCOT IT on system enhancements to the Market Information System (MIS).",
    ],
  },
  OWG: {
    intro: "The Operations Working Group supports ROS by addressing day-to-day operational issues, outage coordination improvements, and real-time reliability procedures.",
    purpose: "Develop and refine operating procedures, outage coordination protocols, and emergency response guidelines for ERCOT system operators.",
    points: [
      "Reviews proposed changes to ERCOT operating guides and emergency operations plans.",
      "Coordinates seasonal readiness reviews, including summer and winter weather preparedness.",
      "Analyzes real-time operational events and recommends procedural improvements.",
      "Interfaces with transmission operators and generation owners on outage scheduling best practices.",
    ],
  },
  PDCWG: {
    intro: "The Performance, Disturbance and Compliance Working Group focuses on post-event analysis of system disturbances and NERC reliability standard compliance.",
    purpose: "Analyze grid disturbance events, track NERC compliance obligations, and recommend corrective actions to improve system reliability.",
    points: [
      "Reviews disturbance reports for events such as frequency excursions, voltage deviations, and generation trips.",
      "Monitors ERCOT's NERC reliability standard compliance program and audit findings.",
      "Develops corrective action plans for standards violations and near-misses.",
      "Coordinates with ERCOT operations on root-cause analysis of significant reliability events.",
    ],
  },
  DWG: {
    intro: "The Dynamics Working Group addresses dynamic modeling of ERCOT's power system, ensuring accurate simulation tools for planning and stability analysis.",
    purpose: "Maintain accurate dynamic models of generation resources and the transmission system to support reliable system planning and contingency studies.",
    points: [
      "Reviews and validates dynamic model data submitted by generators and transmission owners.",
      "Develops guidelines for inverter-based resource modeling as solar and wind penetration increases.",
      "Coordinates with planning engineers on stability studies and model validation benchmarks.",
      "Addresses emerging modeling challenges from battery storage and hybrid resource configurations.",
    ],
  },
  NDSWG: {
    intro: "The Network Data Support Working Group manages the accuracy and integrity of ERCOT's network model, which underpins all power flow, contingency, and planning studies.",
    purpose: "Ensure the ERCOT network model reflects the current state of the transmission system and that data submission processes are efficient and accurate.",
    points: [
      "Reviews data change requests for transmission topology, ratings, and substation configurations.",
      "Maintains processes for timely model updates following system additions and retirements.",
      "Coordinates with transmission owners on data quality and submission deadlines.",
      "Supports the annual model validation process for NERC and regional reliability assessments.",
    ],
  },
  SPWG: {
    intro: "The System Protection Working Group (SPWG) addresses protection system coordination, special protection schemes, and SPS/RAS design across the ERCOT system.",
    purpose: "Develop and review protection system requirements, special protection schemes, and remedial action schemes to maintain system reliability.",
    points: [
      "Reviews proposed SPS and RAS schemes submitted by transmission owners.",
      "Develops protection system design guidelines and performance requirements.",
      "Analyzes protection-related events and recommends improvements to settings and coordination.",
      "Coordinates with dynamics and planning groups on system protection impacts from new resource interconnections.",
    ],
  },
  CMWG: {
    intro: "The Congestion Management Working Group addresses transmission congestion pricing, congestion revenue rights, and related market mechanisms within ERCOT's nodal market.",
    purpose: "Evaluate and recommend improvements to congestion management tools, CRR auction design, and transmission constraint management processes.",
    points: [
      "Reviews CRR auction results, revenue adequacy, and constraint management performance.",
      "Analyzes transmission bottlenecks and recommends market or operational solutions.",
      "Coordinates with planning staff on congestion driven by new load and generation interconnections.",
      "Develops recommendations for improving nodal pricing accuracy and settlement point definitions.",
    ],
  },
  QMWG: {
    intro: "The Qualification Methodology Working Group develops the standards and processes for qualifying resources to participate in ERCOT's wholesale markets.",
    purpose: "Establish and maintain fair, transparent qualification standards for generators, loads, and aggregations seeking to offer ancillary services and energy in ERCOT markets.",
    points: [
      "Reviews qualification testing procedures for ancillary service capability verification.",
      "Addresses emerging qualification challenges for inverter-based resources and battery storage.",
      "Develops methodologies for aggregated demand response and distributed resource qualification.",
      "Coordinates with ERCOT operations on performance monitoring for qualified resources.",
    ],
  },
  MCWG: {
    intro: "The Market Credit Working Group oversees credit policy for ERCOT market participants, addressing collateral requirements, default risk, and credit exposure management.",
    purpose: "Maintain a robust credit framework that protects the market from participant default risk while minimizing unnecessary collateral burdens on creditworthy entities.",
    points: [
      "Reviews credit exposure calculation methodologies and collateral requirement formulas.",
      "Analyzes default events and recommends improvements to credit risk management practices.",
      "Develops policies for new participant types such as aggregators and virtual traders.",
      "Monitors market credit metrics and escalates concerns to WMS and TAC as appropriate.",
    ],
  },
  DSWG: {
    intro: "The Demand Side Working Group focuses on demand response, energy efficiency, and load participation mechanisms in the ERCOT wholesale market.",
    purpose: "Expand and improve demand-side resource participation in ERCOT markets to enhance reliability and provide competitive alternatives to generation resources.",
    points: [
      "Reviews proposed changes to demand response program rules and measurement & verification requirements.",
      "Develops recommendations for integrating large industrial loads as ancillary service providers.",
      "Analyzes barriers to retail customer participation in demand response programs.",
      "Coordinates with ERCOT on demand forecasting improvements and load flexibility modeling.",
    ],
  },
  SAWG: {
    intro: "The Supply Analysis Working Group performs analysis of generation resource adequacy, capacity trends, and supply-side market dynamics within the ERCOT footprint.",
    purpose: "Provide stakeholders with rigorous analysis of generation adequacy, retirement risk, and capacity mix trends to inform market design and planning decisions.",
    points: [
      "Produces periodic generation adequacy assessments and reserve margin forecasts.",
      "Analyzes announced retirements and their reliability impact under different demand scenarios.",
      "Reviews interconnection queue trends and new resource entry timelines.",
      "Informs WMS deliberations on capacity market design and scarcity pricing mechanisms.",
    ],
  },
  RMPTF: {
    intro: "The Retail Market Processes Task Force develops and maintains the operational processes and system requirements for ERCOT's competitive retail market transactions.",
    purpose: "Ensure that retail transaction processes — switching, enrollment, drops, and settlements — function accurately and efficiently for all market participants.",
    points: [
      "Reviews Texas SET transaction standards and recommends version updates.",
      "Develops business requirements for ERCOT retail system enhancements.",
      "Coordinates MarkeTrak dispute resolution process improvements.",
      "Addresses retail process issues arising from new technology, metering deployments, or regulatory mandates.",
    ],
  },
  TDTMS: {
    intro: "The Texas Data Transport Working Group oversees the data communication standards and infrastructure used by ERCOT and market participants for retail market transactions.",
    purpose: "Maintain and evolve the technical standards for electronic data interchange between REPs, utilities, and ERCOT's retail settlement systems.",
    points: [
      "Manages Texas SET version releases and associated testing requirements.",
      "Addresses EDI transaction errors, data quality issues, and system interoperability challenges.",
      "Coordinates with ERCOT IT on retail system upgrades and new transaction types.",
      "Develops implementation timelines and transition plans for new data transport standards.",
    ],
  },
  RCWG: {
    intro: "The Retail Customer Working Group addresses policies and processes that directly affect retail electricity customers in the competitive Texas market.",
    purpose: "Represent and protect retail customer interests in ERCOT market rule development, focusing on consumer protections, billing accuracy, and service quality.",
    points: [
      "Reviews proposed rule changes for customer impact assessment.",
      "Develops recommendations on customer disclosure requirements, contract terms, and complaint processes.",
      "Addresses metering accuracy issues and meter data access rights for customers.",
      "Coordinates with the Public Utility Commission of Texas on retail market consumer protection initiatives.",
    ],
  },
  LFSTF: {
    intro: "The Load Forecasting Stakeholder Task Force engages market participants in improving ERCOT's short- and long-term load forecasting methodologies.",
    purpose: "Enhance forecast accuracy by incorporating stakeholder input on demand trends, weather sensitivity, and the impact of distributed energy resources on system load.",
    points: [
      "Reviews ERCOT's load forecasting models and evaluates proposed methodology improvements.",
      "Analyzes forecast error patterns and recommends adjustments for weather normalization.",
      "Addresses the impact of behind-the-meter solar, demand response, and EVs on net load forecasting.",
      "Coordinates with ERCOT planning on long-range load growth scenarios for resource adequacy studies.",
    ],
  },
  SMTF: {
    intro: "The Settlement Metering Task Force addresses metering standards, data validation, and settlement meter registration processes for ERCOT market participants.",
    purpose: "Ensure accurate, timely, and auditable settlement metering data flows from meters through ERCOT's settlement systems to support fair and correct market settlements.",
    points: [
      "Reviews settlement metering installation and maintenance requirements for generators and loads.",
      "Develops data validation rules and exception handling procedures for meter data gaps.",
      "Addresses advanced metering integration and interval data submission standards.",
      "Coordinates with RMS and COPS on settlement impacts of metering data quality issues.",
    ],
  },
  PIPTF: {
    intro: "The Planning Interim Process Task Force addresses interim planning processes and transmission project coordination during periods of significant grid change or regulatory transition.",
    purpose: "Maintain an effective and adaptive transmission planning process that responds to rapid changes in the generation mix, load growth, and policy requirements.",
    points: [
      "Develops interim procedures for large-load and generation interconnection during high-volume periods.",
      "Coordinates with ERCOT planning staff on study timelines and capacity constraint management.",
      "Reviews proposed improvements to the Regional Transmission Plan process.",
      "Addresses transmission planning challenges created by the growth of renewable energy and battery storage.",
    ],
  },
};

const MEETING_RECORDS = {
  BOARD: {
    active: [
      { id: "BOD-2026-04", date: "Apr 22, 2026", title: "Open Session — Q2 Operations Review"         },
      { id: "BOD-2026-05", date: "May 20, 2026", title: "Open Session — Annual Budget Discussion"      },
      { id: "BOD-2026-06", date: "Jun 17, 2026", title: "Open Session — Strategic Planning"            },
    ],
    sunset: [
      { id: "BOD-2026-03", date: "Mar 25, 2026", title: "Open Session — Q1 Financial Review"           },
      { id: "BOD-2026-02", date: "Feb 18, 2026", title: "Open Session — Regulatory Update"             },
      { id: "BOD-2026-01", date: "Jan 21, 2026", title: "Open Session — 2026 Work Plan Approval"       },
      { id: "BOD-2025-12", date: "Dec 18, 2025", title: "Open Session — Q4 Reliability Report"         },
      { id: "BOD-2025-11", date: "Nov 19, 2025", title: "Open Session — Market Design Review"          },
      { id: "BOD-2025-10", date: "Oct 22, 2025", title: "Open Session — Grid Modernization Update"     },
    ],
  },
  TAC: {
    active: [
      { id: "TAC-2026-04", date: "Apr 30, 2026", title: "Regular — Spring Protocol Revisions"          },
      { id: "TAC-2026-05", date: "May 28, 2026", title: "Regular — Market Credit WG Report"            },
      { id: "TAC-2026-06", date: "Jun 25, 2026", title: "Regular — Summer Readiness Review"            },
    ],
    sunset: [
      { id: "TAC-2026-03", date: "Mar 26, 2026", title: "Regular — Transmission Planning Update"       },
      { id: "TAC-2026-02", date: "Feb 26, 2026", title: "Regular — Retail Market Subcommittee Report"  },
      { id: "TAC-2026-01", date: "Jan 29, 2026", title: "Regular — 2026 Technical Priorities"          },
      { id: "TAC-2025-12", date: "Dec 18, 2025", title: "Regular — Year-End Protocol Review"           },
      { id: "TAC-2025-11", date: "Nov 20, 2025", title: "Regular — NERC Standards Alignment"           },
    ],
  },
  ROS: {
    active: [
      { id: "ROS-2026-04", date: "Apr 08, 2026", title: "Monthly — Reliability Standards Update"       },
      { id: "ROS-2026-05", date: "May 13, 2026", title: "Monthly — Disturbance Analysis"               },
    ],
    sunset: [
      { id: "ROS-2026-03", date: "Mar 11, 2026", title: "Monthly — Q1 Operations Summary"              },
      { id: "ROS-2026-02", date: "Feb 11, 2026", title: "Monthly — NERC Compliance Review"             },
      { id: "ROS-2026-01", date: "Jan 14, 2026", title: "Monthly — 2026 Reliability Priorities"        },
      { id: "ROS-2025-12", date: "Dec 10, 2025", title: "Monthly — Year-End Reliability Assessment"    },
    ],
  },
  WMS: {
    active: [
      { id: "WMS-2026-04", date: "Apr 09, 2026", title: "Monthly — Congestion Revenue Rights"          },
      { id: "WMS-2026-05", date: "May 14, 2026", title: "Monthly — Market Credit Update"               },
    ],
    sunset: [
      { id: "WMS-2026-03", date: "Mar 12, 2026", title: "Monthly — Demand Response Programs"           },
      { id: "WMS-2026-02", date: "Feb 12, 2026", title: "Monthly — Ancillary Services Review"          },
      { id: "WMS-2026-01", date: "Jan 08, 2026", title: "Monthly — 2026 Wholesale Market Priorities"   },
      { id: "WMS-2025-12", date: "Dec 11, 2025", title: "Monthly — Year-End Market Performance"        },
    ],
  },
  RMS: {
    active: [
      { id: "RMS-2026-04", date: "Apr 15, 2026", title: "Monthly — Retail Competition Update"          },
      { id: "RMS-2026-05", date: "May 20, 2026", title: "Monthly — Switch Processing Review"           },
    ],
    sunset: [
      { id: "RMS-2026-03", date: "Mar 18, 2026", title: "Monthly — REP Compliance Report"              },
      { id: "RMS-2026-02", date: "Feb 19, 2026", title: "Monthly — Customer Complaint Trends"          },
      { id: "RMS-2026-01", date: "Jan 15, 2026", title: "Monthly — Retail Market 2026 Outlook"         },
      { id: "RMS-2025-12", date: "Dec 17, 2025", title: "Monthly — Year-End Retail Summary"            },
    ],
  },
  PRS: {
    active: [
      { id: "PRS-2026-08", date: "Apr 24, 2026", title: "Bi-weekly — NPRR Review & Voting"            },
      { id: "PRS-2026-09", date: "May 08, 2026", title: "Bi-weekly — Protocol Redline Review"          },
      { id: "PRS-2026-10", date: "May 22, 2026", title: "Bi-weekly — NPRR Stakeholder Comments"        },
    ],
    sunset: [
      { id: "PRS-2026-07", date: "Apr 10, 2026", title: "Bi-weekly — NPRR Vote Tallies"               },
      { id: "PRS-2026-06", date: "Mar 27, 2026", title: "Bi-weekly — Protocol Change Review"           },
      { id: "PRS-2026-05", date: "Mar 13, 2026", title: "Bi-weekly — NPRR Disposition Update"          },
      { id: "PRS-2026-04", date: "Feb 27, 2026", title: "Bi-weekly — Q1 Protocol Review"               },
    ],
  },
};

const DEFAULT_RECORDS = {
  active: [
    { id: "MTG-2026-04", date: "Apr 16, 2026", title: "Standing — Q2 Work Plan Review"                },
    { id: "MTG-2026-05", date: "May 21, 2026", title: "Standing — Action Item Follow-up"               },
  ],
  sunset: [
    { id: "MTG-2026-03", date: "Mar 19, 2026", title: "Standing — Q1 Status Report"                   },
    { id: "MTG-2026-02", date: "Feb 20, 2026", title: "Standing — Technical Review"                    },
    { id: "MTG-2026-01", date: "Jan 16, 2026", title: "Standing — 2026 Goals & Objectives"            },
  ],
};

// Sunsetted / inactive ERCOT stakeholder bodies — sourced from ercot.com/committees/inactive
const SUNSET_GROUPS = [
  // Board
  { tag: "NC",      parent: "Board",   name: "Nominating Committee"                                        },
  { tag: "RMC",     parent: "Board",   name: "Reliability and Markets Committee"                           },
  { tag: "SNPC",    parent: "Board",   name: "Special Nodal Program Committee"                             },
  { tag: "SUDS",    parent: "Board",   name: "Subcommittee for Unaffiliated Director Searches"             },
  { tag: "TREAC",   parent: "Board",   name: "Texas Regional Entity Advisory Committee"                    },
  // Finance & Audit
  { tag: "CWG",     parent: "Finance", name: "Credit Work Group"                                           },
  // TAC
  { tag: "BESTF",   parent: "TAC",     name: "Battery Energy Storage Task Force"                           },
  { tag: "DGTF",    parent: "TAC",     name: "Distributed Generation Task Force"                           },
  { tag: "DREAMTF", parent: "TAC",     name: "Distributed Resource Energy and Ancillaries Market TF"       },
  { tag: "LFLTF",   parent: "TAC",     name: "Large Flexible Load Task Force"                              },
  { tag: "METF",    parent: "TAC",     name: "Market Enhancement Task Force"                               },
  { tag: "MPDJTF",  parent: "TAC",     name: "Market Participant Default Joint Task Force"                 },
  { tag: "NATF",    parent: "TAC",     name: "Nodal Advisory Task Force"                                   },
  { tag: "RTCTF",   parent: "TAC",     name: "Real-Time Co-Optimization Task Force"                        },
  { tag: "RTCBTF",  parent: "TAC",     name: "Real-Time Co-optimization plus Batteries Task Force"         },
  { tag: "RTWG",    parent: "TAC",     name: "Renewable Technologies Working Group"                        },
  { tag: "SWG",     parent: "TAC",     name: "Seminar Working Group"                                       },
  { tag: "TASORTF", parent: "TAC",     name: "TAC and Subcommittees Organizational Review Task Force"      },
  { tag: "TACSTF",  parent: "TAC",     name: "Technical Advisory Committee Special Task Force"             },
  { tag: "TNT",     parent: "TAC",     name: "Texas Nodal Team"                                            },
  { tag: "TPTF",    parent: "TAC",     name: "Texas Nodal Transition Plan Task Force"                      },
  // COPS
  { tag: "ADRTF",   parent: "COPS",    name: "Alternate Dispute Resolution Task Force"                     },
  { tag: "CCWG",    parent: "COPS",    name: "COPS Communication Working Group"                            },
  { tag: "CPRWG",   parent: "COPS",    name: "Commercial Protocol Revisions Working Group"                 },
  { tag: "CSWG",    parent: "COPS",    name: "Communications and Settlements Working Group"                },
  { tag: "DEWG",    parent: "COPS",    name: "Data Extracts Working Group"                                 },
  { tag: "DRTF",    parent: "COPS",    name: "Demand Response Task Force"                                  },
  { tag: "MDWG",    parent: "COPS",    name: "Market Data Working Group"                                   },
  { tag: "MISUG",   parent: "COPS",    name: "Market Information System User Group"                        },
  { tag: "NDSTF",   parent: "COPS",    name: "NOIE DRG Settlements Task Force"                            },
  { tag: "SDAWG",   parent: "COPS",    name: "Settlement and Data Aggregation Working Group"               },
  { tag: "SEWG",    parent: "COPS",    name: "Settlement and Extracts Working Group"                       },
  { tag: "UFETF",   parent: "COPS",    name: "Unaccounted for Energy Task Force"                           },
  // ROS
  { tag: "CIPAG",   parent: "ROS",     name: "Critical Infrastructure Protection Advisory Group"           },
  { tag: "DCPTF",   parent: "ROS",     name: "Data Change Process Task Force"                              },
  { tag: "DCCTF",   parent: "ROS",     name: "Double Circuit Outage Contingency Task Force"                },
  { tag: "DMTF",    parent: "ROS",     name: "Dynamic Model Task Force"                                    },
  { tag: "GRTF",    parent: "ROS",     name: "Generation Reactive Task Force"                              },
  { tag: "GMDTF",   parent: "ROS",     name: "Geomagnetic Disturbance Task Force"                         },
  { tag: "IBRTF",   parent: "ROS",     name: "Inverter-Based Resource Task Force"                          },
  { tag: "NPGRTF",  parent: "ROS",     name: "Nodal Protocol and Guides Resolution Task Force"             },
  { tag: "OGRTF",   parent: "ROS",     name: "Operating Guides Revision Task Force"                        },
  { tag: "ORG",     parent: "ROS",     name: "Operations Review Group"                                     },
  { tag: "OPSTF",   parent: "ROS",     name: "Operations and Planning Synchronization Task Force"          },
  { tag: "OCITF",   parent: "ROS",     name: "Outage Coordination Improvements Task Force"                 },
  { tag: "OCWG",    parent: "ROS",     name: "Outage Coordination Working Group"                           },
  { tag: "PRTF",    parent: "ROS",     name: "Patton Review Task Force"                                    },
  { tag: "PMTF",    parent: "ROS",     name: "Phasor Measurement Task Force"                               },
  { tag: "PGDTF",   parent: "ROS",     name: "Planning Geomagnetic Disturbance Task Force"                 },
  { tag: "RDWG",    parent: "ROS",     name: "Resource Data Working Group"                                 },
  { tag: "SPS2TF",  parent: "ROS",     name: "SPS Type 2 Task Force"                                      },
  { tag: "VRTF",    parent: "ROS",     name: "Voltage Reduction Task Force"                                },
  { tag: "WOTF",    parent: "ROS",     name: "Wind Operations Task Force"                                  },
  // RMS
  { tag: "AMWG",    parent: "RMS",     name: "Advanced Metering Working Group"                             },
  { tag: "DRNTF",   parent: "RMS",     name: "Disconnect/Reconnect Task Force"                             },
  { tag: "IGTF",    parent: "RMS",     name: "Inadvertent Gain Task Force"                                 },
  { tag: "IDRTF",   parent: "RMS",     name: "Interval Data Recorder Task Force"                           },
  { tag: "LRITF",   parent: "RMS",     name: "Lubbock Retail Integration Task Force"                       },
  { tag: "MKTTF",   parent: "RMS",     name: "MarkeTrak Task Force"                                        },
  { tag: "MARSTF",  parent: "RMS",     name: "Market Advanced Readings and Settlements Task Force"         },
  { tag: "MCT",     parent: "RMS",     name: "Market Coordination Team for Texas SET Version Releases"     },
  { tag: "MMWG",    parent: "RMS",     name: "Market Metrics Working Group"                                },
  { tag: "MTTF",    parent: "RMS",     name: "Mass Transition Task Force"                                  },
  { tag: "TAMTF",   parent: "RMS",     name: "Meter Tampering Task Force"                                  },
  { tag: "MITF",    parent: "RMS",     name: "Metering Issues Task Force"                                  },
  { tag: "PWG",     parent: "RMS",     name: "Profiling Working Group"                                     },
  { tag: "RAMP",    parent: "RMS",     name: "Retail Advanced Metering Process Task Force"                 },
  { tag: "RECTF",   parent: "RMS",     name: "Retail Emergency Conditions Task Force"                      },
  { tag: "RMRTF",   parent: "RMS",     name: "Retail Market Revisions Task Force"                          },
  { tag: "RMWG",    parent: "RMS",     name: "Retail Metering Working Group"                               },
  { tag: "STTF",    parent: "RMS",     name: "Sharyland Transition Task Force"                             },
  { tag: "TCTF",    parent: "RMS",     name: "Terms and Conditions Task Force"                             },
  { tag: "TXSET",   parent: "RMS",     name: "Texas Standard Electronic Transaction Working Group"         },
  { tag: "TTPT",    parent: "RMS",     name: "Texas Test Plan Team"                                        },
  { tag: "TITF",    parent: "RMS",     name: "Transaction Improvement Task Force"                          },
  // PRS
  { tag: "CRB",     parent: "PRS",     name: "CBA Review Board"                                            },
  { tag: "NPRSA",   parent: "PRS",     name: "Nodal Protocol/Reliability Standards Alignment TF"           },
  { tag: "PRRTF",   parent: "PRS",     name: "Protocol Revision Request Task Force"                        },
  { tag: "RPRSTF",  parent: "PRS",     name: "Replacement Reserve Service Task Force"                      },
  { tag: "RTF",     parent: "PRS",     name: "Resource Definition Task Force"                              },
  // WMS
  { tag: "BEERTF",  parent: "WMS",     name: "Balancing EILS and Extra Reserves Task Force"                },
  { tag: "COTF",    parent: "WMS",     name: "Co-Optimization Task Force"                                  },
  { tag: "CATF",    parent: "WMS",     name: "Cost Allocation Task Force"                                  },
  { tag: "EILTF",   parent: "WMS",     name: "Emergency Interruptible Load Task Force"                     },
  { tag: "ETWG",    parent: "WMS",     name: "Emerging Technologies Working Group"                         },
  { tag: "GATF",    parent: "WMS",     name: "Generation Adequacy Task Force"                              },
  { tag: "LTSTF",   parent: "WMS",     name: "Long-Term Solution Task Force"                               },
  { tag: "MSWG",    parent: "WMS",     name: "Market Settlements Working Group"                            },
  { tag: "NNSTF",   parent: "WMS",     name: "Nodal Non-Spin Task Force"                                   },
  { tag: "PERTF",   parent: "WMS",     name: "Potomac Economics Recommendations Task Force"                },
  { tag: "QSTF",    parent: "WMS",     name: "Quick Start Task Force"                                      },
  { tag: "RDTF",    parent: "WMS",     name: "Reliability Deployment Task Force"                           },
  { tag: "RTTF",    parent: "WMS",     name: "Renewables and Transmission Task Force"                      },
  { tag: "RCWG",    parent: "WMS",     name: "Resource Cost Working Group"                                 },
  { tag: "VCWG",    parent: "WMS",     name: "Verifiable Cost Working Group"                               },
  { tag: "FCTF",    parent: "WMS",     name: "WMS Frequency Control Task Force"                            },
  { tag: "WCATF",   parent: "WMS",     name: "Wind Cost Allocation Task Force"                             },
  // Other
  { tag: "CREZ",    parent: "Other",   name: "Competitive Renewable Energy Zone Task Force"                },
  { tag: "EMSWG",   parent: "Other",   name: "Energy Management Systems Working Group"                     },
  { tag: "FAST",    parent: "Other",   name: "Future Ancillary Services Team"                              },
  { tag: "NRWG",    parent: "Other",   name: "NERC Reliability Working Group"                              },
  { tag: "SDWG",    parent: "Other",   name: "Scenario Development Working Group"                          },
  { tag: "TRE",     parent: "Other",   name: "Texas Reliability Entity, Inc."                              },
  // Nodal Projects
  { tag: "APIS",    parent: "Nodal",   name: "Application Programming Interface Subgroup"                  },
  { tag: "CRR",     parent: "Nodal",   name: "Congestion Revenue Rights"                                   },
  { tag: "EDS",     parent: "Nodal",   name: "Early Delivery System Project"                               },
  { tag: "SEM",     parent: "Nodal",   name: "Single Entry Model"                                          },
];

const SUNSET_PARENTS = ["All","TAC","ROS","WMS","RMS","PRS","COPS","Board","Finance","Other","Nodal"];

function MeetingListPanel({ label, items, maxHeight, statusColor }) {
  const [query, setQuery] = React.useState("");
  const filtered = items.filter(item => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return item.id.toLowerCase().includes(q) ||
           item.title.toLowerCase().includes(q) ||
           item.date.toLowerCase().includes(q);
  });
  return (
    <div className="mt-list-panel">
      <style>{`
        .mt-list-panel { margin-top: 14px; border-top: 1px dashed var(--rule-2); padding-top: 12px; }
        .mt-list-lbl-row { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
        .mt-list-lbl {
          font-family: var(--mono); font-size: 10px; font-weight: 600;
          letter-spacing: .1em; text-transform: uppercase; padding: 2px 8px; border-radius: 5px;
        }
        .mt-list-search-wrap { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
        .mt-list-search {
          flex: 1; padding: 6px 10px; border: 1px solid var(--rule-2); border-radius: 7px;
          background: var(--bg); color: var(--ink); font-family: var(--mono); font-size: 11.5px;
          outline: none; transition: border-color .15s;
        }
        .mt-list-search:focus { border-color: var(--accent); }
        .mt-list-search::placeholder { color: var(--muted); }
        .mt-list-count { font-family: var(--mono); font-size: 10.5px; color: var(--muted); white-space: nowrap; }
        .mt-list-scroll { overflow-y: auto; display: flex; flex-direction: column; gap: 1px; scrollbar-width: thin; }
        .mt-list-item {
          display: flex; align-items: center; gap: 10px; padding: 5px 8px; border-radius: 6px;
          border: 1px solid transparent; cursor: pointer; transition: background .12s, border-color .12s;
        }
        .mt-list-item:hover { background: var(--accent-soft); border-color: var(--rule-2); }
        .mt-list-id { font-family: var(--mono); font-size: 11px; font-weight: 600; color: var(--accent-2); min-width: 96px; flex-shrink: 0; }
        .mt-list-date { font-family: var(--mono); font-size: 10.5px; color: var(--muted); white-space: nowrap; flex-shrink: 0; }
        .mt-list-title { font-size: 12px; color: var(--ink-2); line-height: 1.3; flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .mt-list-item:hover .mt-list-title { color: var(--ink); }
        .mt-list-empty { padding: 14px; text-align: center; font-size: 12px; color: var(--muted); }
      `}</style>
      <div className="mt-list-lbl-row">
        <span className="mt-list-lbl" style={{ background: statusColor + "22", color: statusColor }}>{label}</span>
      </div>
      <div className="mt-list-search-wrap">
        <input className="mt-list-search" type="text"
          placeholder={`Search ${label.toLowerCase()} meetings…`}
          value={query} onChange={e => setQuery(e.target.value)} spellCheck={false}
        />
        <span className="mt-list-count">{filtered.length} / {items.length}</span>
      </div>
      <div className="mt-list-scroll" style={{ maxHeight }}>
        {filtered.length === 0
          ? <div className="mt-list-empty">No matching meetings</div>
          : filtered.map(item => (
            <div key={item.id} className="mt-list-item" title={item.title}>
              <span className="mt-list-id">{item.id}</span>
              <span className="mt-list-date">{item.date}</span>
              <span className="mt-list-title">{item.title}</span>
            </div>
          ))
        }
      </div>
    </div>
  );
}

function NodeInfoPanel({ node }) {
  const info = NODE_INFO[node.id] || {
    intro: `${node.name} is a working group under the ERCOT stakeholder process, responsible for technical analysis and protocol recommendations in its domain.`,
    purpose: `Develop recommendations and provide subject-matter expertise to its parent subcommittee on issues within the ${node.tag} scope.`,
    points: [
      "Meets on a standing schedule; open to ERCOT market participants and interested parties.",
      "Produces reports, white papers, and voting recommendations forwarded to the parent subcommittee.",
      "May spawn sub-task forces for time-limited issues requiring focused stakeholder engagement.",
    ],
  };
  return (
    <div className="mt-info-panel">
      <style>{`
        .mt-info-panel { margin-top: 16px; border-top: 1px dashed var(--rule-2); padding-top: 14px; }
        .mt-info-intro {
          font-size: 13px; color: var(--ink); line-height: 1.65;
          margin-bottom: 12px;
        }
        .mt-info-purpose-lbl {
          font-family: var(--mono); font-size: 10px; font-weight: 600;
          letter-spacing: .1em; text-transform: uppercase;
          padding: 2px 8px; border-radius: 5px; margin-bottom: 8px; display: inline-block;
          background: color-mix(in oklab, var(--warn), transparent 85%);
          color: var(--warn);
        }
        .mt-info-purpose {
          font-size: 12.5px; color: var(--ink-2); line-height: 1.6;
          font-style: italic; margin-bottom: 14px;
          padding-left: 10px; border-left: 2px solid var(--accent);
        }
        .mt-info-points-lbl {
          font-family: var(--mono); font-size: 10px; font-weight: 600;
          letter-spacing: .1em; text-transform: uppercase; color: var(--muted);
          margin-bottom: 8px;
        }
        .mt-info-points { display: flex; flex-direction: column; gap: 6px; }
        .mt-info-point {
          display: flex; align-items: baseline; gap: 8px;
          font-size: 12.5px; color: var(--ink-2); line-height: 1.55;
        }
        .mt-info-dot {
          width: 5px; height: 5px; border-radius: 50%;
          background: var(--accent); flex-shrink: 0; margin-top: 6px;
        }
      `}</style>
      <p className="mt-info-intro">{info.intro}</p>
      <div className="mt-info-purpose-lbl">Mission</div>
      <p className="mt-info-purpose">{info.purpose}</p>
      <div className="mt-info-points-lbl">Main Tasks</div>
      <div className="mt-info-points">
        {info.points.map((pt, i) => (
          <div key={i} className="mt-info-point">
            <span className="mt-info-dot"/>
            <span>{pt}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function SunsetGroupsPanel() {
  const [query, setQuery] = React.useState("");
  const [parentFilter, setParentFilter] = React.useState("All");

  const filtered = SUNSET_GROUPS.filter(g => {
    const matchParent = parentFilter === "All" || g.parent === parentFilter;
    const q = query.trim().toLowerCase();
    const matchQ = !q || g.tag.toLowerCase().includes(q) || g.name.toLowerCase().includes(q) || g.parent.toLowerCase().includes(q);
    return matchParent && matchQ;
  });

  return (
    <div className="mt-sunset">
      <style>{`
        .mt-sunset {
          border: 1px solid var(--rule); border-radius: var(--radius);
          background: linear-gradient(180deg, var(--panel), var(--bg-2));
          padding: 22px; box-shadow: var(--shadow-1);
          position: relative; overflow: hidden;
        }
        .mt-sunset::before {
          content: ""; position: absolute; inset: 0;
          background-image: repeating-linear-gradient(90deg, rgba(27,26,23,.03) 0 1px, transparent 1px 28px);
          pointer-events: none;
        }
        .mt-sunset-eye {
          font-family: var(--mono); font-size: 10.5px; letter-spacing: .14em;
          color: var(--muted); text-transform: uppercase;
        }
        .mt-sunset-title {
          font-family: var(--serif); font-size: 26px; line-height: 1.1;
          margin: 2px 0 4px; font-weight: 400; color: var(--ink);
        }
        .mt-sunset-sub { color: var(--ink-2); font-size: 13px; margin-bottom: 14px; }
        .mt-sunset-filters {
          display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 12px;
        }
        .mt-sunset-filter {
          padding: 4px 10px; border-radius: 6px;
          border: 1px solid var(--rule-2);
          font-family: var(--mono); font-size: 11px; font-weight: 600;
          color: var(--ink-2); background: transparent; cursor: pointer;
          transition: border-color .12s, background .12s, color .12s;
        }
        .mt-sunset-filter:hover { border-color: var(--accent); color: var(--accent); }
        .mt-sunset-filter.is-on { background: var(--ink); color: var(--bg); border-color: var(--ink); }
        .mt-sunset-search-wrap { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
        .mt-sunset-search {
          flex: 1; padding: 7px 10px; border: 1px solid var(--rule-2); border-radius: 7px;
          background: var(--bg); color: var(--ink); font-family: var(--mono); font-size: 11.5px;
          outline: none; transition: border-color .15s;
        }
        .mt-sunset-search:focus { border-color: var(--accent); }
        .mt-sunset-search::placeholder { color: var(--muted); }
        .mt-sunset-count { font-family: var(--mono); font-size: 10.5px; color: var(--muted); white-space: nowrap; }
        .mt-sunset-list { overflow-y: auto; display: flex; flex-direction: column; gap: 1px; scrollbar-width: thin; max-height: 340px; }
        .mt-sunset-item {
          display: flex; align-items: center; gap: 10px; padding: 5px 8px; border-radius: 6px;
          border: 1px solid transparent; cursor: pointer; transition: background .12s, border-color .12s;
        }
        .mt-sunset-item:hover { background: var(--accent-soft); border-color: var(--rule-2); }
        .mt-sunset-tag {
          font-family: var(--mono); font-size: 11px; font-weight: 600;
          color: var(--accent-2); min-width: 72px; flex-shrink: 0;
        }
        .mt-sunset-parent {
          font-family: var(--mono); font-size: 10px; font-weight: 600; letter-spacing: .04em;
          padding: 2px 6px; border-radius: 4px;
          background: var(--bg-2); color: var(--muted);
          flex-shrink: 0; white-space: nowrap;
        }
        .mt-sunset-name {
          font-size: 12px; color: var(--ink-2); line-height: 1.3;
          flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
        }
        .mt-sunset-item:hover .mt-sunset-name { color: var(--ink); }
        .mt-sunset-empty { padding: 14px; text-align: center; font-size: 12px; color: var(--muted); }
      `}</style>

      <div className="mt-sunset-eye">Meeting Tracks</div>
      <h2 className="mt-sunset-title">Sunset Groups</h2>
      <div className="mt-sunset-sub">
        Inactive ERCOT stakeholder committees, working groups, and task forces — {SUNSET_GROUPS.length} total.
      </div>

      <div className="mt-sunset-filters">
        {SUNSET_PARENTS.map(p => (
          <button key={p}
            className={`mt-sunset-filter ${parentFilter === p ? "is-on" : ""}`}
            onClick={() => setParentFilter(p)}
          >{p}</button>
        ))}
      </div>

      <div className="mt-sunset-search-wrap">
        <input className="mt-sunset-search" type="text"
          placeholder="Search by tag, name, or parent…"
          value={query} onChange={e => setQuery(e.target.value)} spellCheck={false}
        />
        <span className="mt-sunset-count">{filtered.length} / {SUNSET_GROUPS.length}</span>
      </div>

      <div className="mt-sunset-list">
        {filtered.length === 0
          ? <div className="mt-sunset-empty">No matching groups</div>
          : filtered.map(g => (
            <div key={g.tag + g.parent} className="mt-sunset-item" title={g.name}>
              <span className="mt-sunset-tag">{g.tag}</span>
              <span className="mt-sunset-parent">{g.parent}</span>
              <span className="mt-sunset-name">{g.name}</span>
            </div>
          ))
        }
      </div>
    </div>
  );
}

// Every tag that the Sunsetted branch accounts for. A committee in the ledger
// that has no COMMITTEE_PARENT entry but does appear here is already filed —
// as inactive — so it is not also listed under "Unfiled".
const SUNSET_TAGS = new Set(SUNSET_GROUPS.map(g => g.tag));

// Resolve a tree node to a committee folder, or null for the structural
// folders (the Sunsetted root, its per-parent groupings, and Unfiled).
//
// There is no id→folder alias map any more, and that is the point: the active
// tree is generated from the ledger, so a node's id IS its committee folder.
// The old map existed because the hand-written tree used its own ids, and it
// had become actively wrong — it carried `PLWG: "PRS"`, because the tree's PRS
// node was keyed "PLWG". PLWG is a real committee with 107 meetings of its
// own, so the alias pointed the Planning Working Group at the Protocol
// Revision Subcommittee and left the real PLWG unreachable.
function resolveCommittee(node) {
  if (node.id === "SUNSET" || node.id === "UNFILED"
      || node.id.startsWith("sunset-grp-")) return null;
  if (node.id.startsWith("sunset-")) return node.tag;
  return node.tag;
}

function MeetingTracksOrgChart({ onGroupClick }) {
  // Full ERCOT stakeholder process: the active committee tree — generated from
  // the committee ledger, see buildOrgTree — plus a collapsible
  // "Sunsetted / Inactive Groups" branch grouped by parent.
  const [committees, setCommittees] = React.useState(null);
  React.useEffect(() => {
    let alive = true;
    fetch(`${STK_BASE}/_committees.json`, { cache: "no-store" })
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (alive) setCommittees((d && d.committees) || {}); })
      .catch(() => { if (alive) setCommittees({}); })   // spine still renders
    return () => { alive = false; };
  }, []);

  const tree = React.useMemo(() => buildOrgTree(committees || {}), [committees]);

  const roots = React.useMemo(() => {
    // A group the active tree now carries must not also be listed as
    // sunsetted. RTCBTF, TXSET and BESTF are on both lists.
    const active = new Set();
    (function walk(n) { active.add(n.tag); (n.children || []).forEach(walk); })(tree);
    const byParent = {};
    SUNSET_GROUPS.filter(g => !active.has(g.tag))
      .forEach(g => { (byParent[g.parent] = byParent[g.parent] || []).push(g); });
    const sunsetFolder = {
      id: "SUNSET", tag: "Inactive", name: "Sunsetted / Inactive Groups",
      children: SUNSET_PARENTS.filter(p => p !== "All" && byParent[p]).map(p => ({
        id: "sunset-grp-" + p, tag: p, name: p + " — sunsetted groups",
        children: byParent[p].map(g => ({ id: "sunset-" + g.tag, tag: g.tag, name: g.name })),
      })),
    };
    return [tree, sunsetFolder];
  }, [tree]);

  // The active hierarchy shows fully expanded so the whole structure is
  // visible; the Sunsetted branch starts collapsed. This re-runs when the
  // ledger arrives, but `=== undefined` means it never re-opens a branch the
  // reader has collapsed by hand.
  const [expanded, setExpanded] = React.useState({});
  React.useEffect(() => {
    setExpanded(prev => {
      const next = { ...prev };
      (function walk(n) {
        if ((n.children || []).length) {
          if (next[n.id] === undefined) next[n.id] = true;
          n.children.forEach(walk);
        }
      })(tree);
      return next;
    });
  }, [tree]);
  const toggle = (id) => setExpanded(e => ({ ...e, [id]: !e[id] }));

  const FolderIcon = ({ open }) => (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {open
        ? <path d="M3 8h5l2-2h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/>
        : <path d="M3 7a1 1 0 0 1 1-1h4l2 2h9a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/>}
    </svg>
  );
  const FileIcon = () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>
    </svg>
  );

  const renderNode = (node, depth = 0) => {
    const isOpen = !!expanded[node.id];
    const hasKids = (node.children || []).length > 0;
    return (
      <div key={node.id} className="mt-row-wrap">
        <div className={`mt-node depth-${depth}`}
          onClick={() => {
            const committee = resolveCommittee(node);
            if (committee && onGroupClick) onGroupClick(committee, node.name);
            else if (hasKids) toggle(node.id);
          }}>
          {hasKids ? (
            <button className="mt-chev" onClick={(e) => { e.stopPropagation(); toggle(node.id); }}
              aria-label={isOpen ? "Collapse" : "Expand"}>
              <svg width="12" height="12" viewBox="0 0 24 24" style={{ transform: isOpen ? "rotate(90deg)" : "none", transition: "transform .15s" }}>
                <path d="m9 6 6 6-6 6" stroke="currentColor" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </button>
          ) : <span className="mt-chev-spacer"/>}
          <span className="mt-ficon">{hasKids ? <FolderIcon open={isOpen}/> : <FileIcon/>}</span>
          <span className="mt-tag">{node.tag}</span>
          <span className="mt-name">{node.name}</span>
          {hasKids && <span className="mt-count">{node.children.length}</span>}
        </div>
        {isOpen && hasKids && (
          <div className="mt-children">{node.children.map(c => renderNode(c, depth + 1))}</div>
        )}
      </div>
    );
  };

  return (
    <React.Fragment>
      <div className="pt-orgchart">
        <style>{`
          .pt-orgchart {
            border: 1px solid var(--rule);
            background:
              radial-gradient(120% 80% at 0% 0%, var(--accent-soft) 0%, transparent 55%),
              linear-gradient(180deg, var(--panel), var(--bg-2));
            border-radius: var(--radius); padding: 21px 24px 25px; box-shadow: var(--shadow-1);
            display: block;
            position: relative; overflow: hidden; margin-bottom: 16px;
          }
          .pt-orgchart::before {
            content: ""; position: absolute; inset: 0;
            background-image: repeating-linear-gradient(90deg, rgba(27,26,23,.03) 0 1px, transparent 1px 28px);
            pointer-events: none;
          }
          .mt-head-eye { font-family: var(--mono); font-size: 11px; letter-spacing: .14em; color: var(--muted); text-transform: uppercase; }
          .mt-head-title { font-family: var(--serif); font-size: 32px; line-height: 1.1; margin: 2px 0 6px; font-weight: 400; color: var(--ink); }
          .mt-head-sub { color: var(--ink-2); font-size: 14px; margin-bottom: 18px; }
          .mt-tree { position: relative; font-size: 14px; }
          .mt-row-wrap { position: relative; }
          .mt-children { position: relative; padding-left: 17px; margin-left: 14px; border-left: 1px dashed var(--rule-2); }
          .mt-node { display: flex; align-items: center; gap: 10px; padding: 8px 12px; margin: 2px 0; border-radius: 9px; color: var(--ink-2); cursor: pointer; transition: background .12s, color .12s; }
          .mt-node:hover { background: var(--bg-2); color: var(--ink); }
          .mt-node.is-sel { background: var(--ink); color: var(--bg); }
          .mt-node.is-sel .mt-tag { background: color-mix(in oklab, var(--bg), transparent 80%); color: var(--bg); }
          .mt-node.depth-0 .mt-tag { background: var(--accent); color: #fff; }
          .mt-node.depth-1 .mt-tag { background: var(--accent-soft); color: var(--accent-2); }
          .mt-chev { width: 21px; height: 21px; border-radius: 4px; display: grid; place-items: center; color: inherit; background: transparent; }
          .mt-chev:hover { background: color-mix(in oklab, currentColor, transparent 85%); }
          .mt-chev-spacer { width: 21px; height: 21px; display: inline-block; }
          .mt-ficon { display: grid; place-items: center; color: var(--accent-2); flex: 0 0 auto; }
          .mt-node.depth-0 .mt-ficon { color: var(--accent); }
          .mt-tag { font-family: var(--mono); font-size: 11.5px; font-weight: 600; padding: 3px 7px; border-radius: 4px; background: var(--bg-2); color: var(--ink-2); letter-spacing: .02em; flex: 0 0 auto; }
          .mt-name { flex: 1; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .mt-count { font-family: var(--mono); font-size: 11.5px; color: var(--muted); padding: 1px 8px; border-radius: 999px; border: 1px solid var(--rule-2); }
          .mt-node.is-sel .mt-count { color: var(--bg); border-color: color-mix(in oklab, var(--bg), transparent 70%); }
          .mt-detail { position: relative; border-left: 1px dashed var(--rule-2); padding-left: 22px; overflow-y: auto; max-height: 560px; scrollbar-width: thin; }
          @media (max-width: 820px) { .mt-detail { border-left: 0; padding-left: 0; border-top: 1px dashed var(--rule-2); padding-top: 16px; max-height: none; } }
          .mt-detail-tag { display: inline-block; font-family: var(--mono); font-size: 12px; font-weight: 600; padding: 3px 8px; border-radius: 6px; background: var(--accent-soft); color: var(--accent-2); }
          .mt-detail-name { font-family: var(--serif); font-size: 25px; font-weight: 400; color: var(--ink); margin: 8px 0 4px; line-height: 1.2; }
          .mt-detail-sub { font-size: 13.5px; color: var(--muted); margin-bottom: 4px; }
        `}</style>

        <div>
          <div className="mt-head-eye">Meeting Tracks</div>
          <h2 className="mt-head-title">ERCOT Stakeholder Process</h2>
          <div className="mt-head-sub">Click a group name to open its meetings; use the chevron to expand or collapse.</div>
          <div className="mt-tree">{roots.map(r => renderNode(r))}</div>
        </div>
      </div>
    </React.Fragment>
  );
}

window.MeetingTracksOrgChart = MeetingTracksOrgChart;

// ─── Meeting Tracks — Group homepage ─────────────────────────────────────────
// Shown when a group name is clicked in the tree. Lists the group's meetings,
// grouped by year (current year expanded, past years collapsed); each meeting
// shows its date and document count, expandable to a document list (collapsed
// by default). Each document opens its Item homepage via onDocClick.
const STK_BASE = "/Power.Talks/Documents%20Database/ERCOT.STKHDR.MEETS";

function docExt(name) {
  const m = /\.([a-z0-9]+)$/i.exec(name || "");
  return m ? m[1].toLowerCase() : "";
}

function MeetingTracksGroupHome({ committee, groupName, onBack, onReportClick }) {
  const [data, setData] = React.useState(null);
  const [reports, setReports] = React.useState({});
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState(null);
  const [openYears, setOpenYears] = React.useState({});

  React.useEffect(() => {
    setLoading(true); setError(null); setData(null);
    fetch(`${STK_BASE}/${encodeURIComponent(committee)}/_manifest.json`, { cache: "no-store" })
      .then(r => r.ok ? r.json() : Promise.reject(`HTTP ${r.status}`))
      .then(d => {
        setData(d); setLoading(false);
        const cur = String(new Date().getFullYear());
        const years = {};
        (d.meetings || []).forEach(m => { years[m.date.slice(0, 4)] = m.date.slice(0, 4) === cur; });
        setOpenYears(years);
      })
      .catch(e => { setError(String(e)); setLoading(false); });
  }, [committee]);

  // Which of this committee's meetings already have a report. A miss here is
  // not an error -- it only means no date gets the badge -- so the meeting
  // list never waits on it and never fails because of it.
  React.useEffect(() => {
    fetch(`${STK_BASE}/_reports.json`, { cache: "no-store" })
      .then(r => r.ok ? r.json() : Promise.reject())
      .then(d => {
        const have = {};
        (d.reports || []).forEach(r => { if (r.committee === committee) have[r.date] = r; });
        setReports(have);
      })
      .catch(() => setReports({}));
  }, [committee]);

  const byYear = React.useMemo(() => {
    const groups = {};
    (data && data.meetings ? data.meetings : []).forEach(m => {
      (groups[m.date.slice(0, 4)] = groups[m.date.slice(0, 4)] || []).push(m);
    });
    return Object.keys(groups).sort((a, b) => b.localeCompare(a)).map(y => [y, groups[y]]);
  }, [data]);

  const toggleYear = (y) => setOpenYears(s => ({ ...s, [y]: !s[y] }));

  return (
    <div className="mt-group">
      <style>{`
        .mt-group { border: 1px solid var(--rule); background: linear-gradient(180deg, var(--panel), var(--bg-2)); border-radius: var(--radius); padding: 18px 22px 24px; box-shadow: var(--shadow-1); margin-bottom: 16px; }
        .mt-group-back { display: inline-flex; align-items: center; gap: 6px; font-family: var(--mono); font-size: 11px; color: var(--accent-2); cursor: pointer; background: none; border: 0; padding: 4px 0; margin-bottom: 10px; }
        .mt-group-back:hover { color: var(--accent); }
        .mt-group-eye { font-family: var(--mono); font-size: 10.5px; letter-spacing: .14em; color: var(--muted); text-transform: uppercase; }
        .mt-group-title { font-family: var(--serif); font-size: 26px; line-height: 1.1; margin: 2px 0 4px; font-weight: 400; color: var(--ink); }
        .mt-group-sub { color: var(--ink-2); font-size: 13px; margin-bottom: 16px; }
        .mt-year { border-top: 1px solid var(--rule); }
        .mt-year-hd { display: flex; align-items: center; gap: 9px; padding: 11px 4px; cursor: pointer; }
        .mt-year-hd:hover { background: var(--bg-2); }
        .mt-year-chev { width: 16px; transition: transform .15s; color: var(--muted); flex: 0 0 auto; }
        .mt-year-name { font-family: var(--mono); font-size: 14px; font-weight: 700; color: var(--ink); }
        .mt-year-meta { font-family: var(--mono); font-size: 11px; color: var(--muted); margin-left: auto; }
        .mt-mtg { margin: 1px 0 1px 26px; }
        .mt-mtg-hd { display: flex; align-items: center; gap: 10px; width: 100%; padding: 6px 9px; border-radius: 8px; cursor: pointer; border: 1px solid transparent; background: none; font: inherit; text-align: left; }
        .mt-mtg-hd:hover { background: var(--accent-soft); border-color: var(--rule-2); }
        .mt-mtg-hd:hover .mt-mtg-date { color: var(--accent); }
        .mt-mtg-date { font-family: var(--mono); font-size: 12.5px; font-weight: 600; color: var(--accent-2); min-width: 104px; flex: 0 0 auto; }
        .mt-mtg-badge { font-family: var(--mono); font-size: 8.5px; font-weight: 700; letter-spacing: .1em; text-transform: uppercase; color: var(--accent-2); background: var(--accent-soft); border-radius: 4px; padding: 2px 5px; flex: 0 0 auto; }
        .mt-mtg-count { font-size: 12px; color: var(--ink-2); }
        .mt-group-note { font-size: 12.5px; color: var(--muted); font-family: var(--mono); padding: 24px 4px; }
      `}</style>

      <button className="mt-group-back" onClick={onBack}>← ERCOT Stakeholder Process</button>
      <div className="mt-group-eye">Meeting Tracks · {committee}</div>
      <h2 className="mt-group-title">{groupName || committee}</h2>

      {loading && <div className="mt-group-note">Loading meetings…</div>}
      {error && (
        <div className="mt-group-note">
          {error.includes("404")
            ? `No downloaded meetings on file for ${committee} yet.`
            : error.toLowerCase().includes("failed to fetch")
            ? "Open via http://localhost, not file://."
            : `Could not load meetings. (${error})`}
        </div>
      )}
      {data && (
        <>
          <div className="mt-group-sub">{data.meeting_count} meeting(s) on file.</div>
          {byYear.map(([year, meetings]) => {
            const yOpen = !!openYears[year];
            const yDocs = meetings.reduce((s, m) => s + m.doc_count, 0);
            return (
              <div className="mt-year" key={year}>
                <div className="mt-year-hd" onClick={() => toggleYear(year)}>
                  <svg className="mt-year-chev" width="14" height="14" viewBox="0 0 24 24" style={{ transform: yOpen ? "rotate(90deg)" : "none" }}>
                    <path d="m9 6 6 6-6 6" stroke="currentColor" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round"/>
                  </svg>
                  <span className="mt-year-name">{year}</span>
                  <span className="mt-year-meta">{meetings.length} meeting(s) · {yDocs} doc(s)</span>
                </div>
                {yOpen && meetings.map(m => (
                  <div className="mt-mtg" key={m.date}>
                    {/* The whole line is the link to the meeting's report. The
                        documents live on that page, so the row no longer opens
                        a list of its own. */}
                    <button className="mt-mtg-hd"
                      title={reports[m.date]
                        ? "Open the meeting report"
                        : "Open the meeting report (none written for this meeting yet)"}
                      onClick={() => onReportClick && onReportClick(committee, m.date)}>
                      <span className="mt-mtg-date">{m.date}</span>
                      {reports[m.date] && <span className="mt-mtg-badge">report</span>}
                      <span className="mt-mtg-count">{m.doc_count} document{m.doc_count === 1 ? "" : "s"}</span>
                    </button>
                  </div>
                ))}
              </div>
            );
          })}
        </>
      )}
    </div>
  );
}

window.MeetingTracksGroupHome = MeetingTracksGroupHome;

// ─── Meeting Tracks — Item (document) homepage ───────────────────────────────
// Shown when a document is clicked in a group homepage. The Paper Trails
// counterpart of this view is DocumentSummaryView: the content window carries
// the document's own report — title, executive summary, and a link that
// downloads the original — while the right panel carries who presented it.
//
// The report comes from the meeting Profile.json's `document_reports` array
// (written by gen_stkhdr_doc_summaries.py), matched on the filename. The
// download link never waits on that fetch: a document with no summary yet
// still opens.
function MeetingTracksItemHome({ committee, date, file, groupName, onBack }) {
  const url = `${STK_BASE}/${encodeURIComponent(committee)}/${encodeURIComponent(date)}/${encodeURIComponent(file)}`;
  const ext = docExt(file);
  const TYPE = {
    pdf: "PDF document", doc: "Word document", docx: "Word document",
    xls: "Excel workbook", xlsx: "Excel workbook", ppt: "PowerPoint", pptx: "PowerPoint",
    zip: "Document bundle (ZIP)",
  };

  const [report, setReport] = React.useState(null);
  const [state, setState] = React.useState("loading");

  React.useEffect(() => {
    if (!committee || !date || !file) { setReport(null); setState("idle"); return; }
    let live = true;
    setReport(null); setState("loading");
    const prof = `${STK_BASE}/${encodeURIComponent(committee)}/${encodeURIComponent(date)}`
      + `/Quick%20runs/${encodeURIComponent(committee + "-" + date)}%20Profile.json`;
    fetch(prof, { cache: "no-store" })
      .then(r => r.ok ? r.json() : Promise.reject(`HTTP ${r.status}`))
      .then(d => {
        if (!live) return;
        const list = (d && d.document_reports) || [];
        setReport(list.find(e => e && e.file === file) || null);
        setState("ready");
      })
      .catch(() => { if (live) setState("error"); });
    return () => { live = false; };
  }, [committee, date, file]);

  // Until the report arrives (or when none exists), the filename read as
  // "[Title Name].[ext]" is the title — the same fallback Paper Trails uses.
  const title = (report && report.title)
    || file.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
  const summary = report && report.executive_summary;

  return (
    <div className="mt-item">
      <style>{`
        .mt-item { border: 1px solid var(--rule); background: linear-gradient(180deg, var(--panel), var(--bg-2)); border-radius: var(--radius); padding: 18px 22px 26px; box-shadow: var(--shadow-1); margin-bottom: 16px; max-width: 760px; }
        .mt-item-back { display: inline-flex; align-items: center; gap: 6px; font-family: var(--mono); font-size: 11px; color: var(--accent-2); cursor: pointer; background: none; border: 0; padding: 4px 0; margin-bottom: 12px; }
        .mt-item-back:hover { color: var(--accent); }
        .mt-item-eye { font-family: var(--mono); font-size: 10.5px; letter-spacing: .14em; color: var(--muted); text-transform: uppercase; }
        .mt-item-name { font-family: var(--serif); font-size: 22px; line-height: 1.25; margin: 4px 0 6px; font-weight: 400; color: var(--ink); word-break: break-word; }
        .mt-item-tags { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 16px; }
        .mt-item-tag { font-family: var(--mono); font-size: 10px; font-weight: 600; letter-spacing: .06em; padding: 2px 9px; border-radius: 99px; background: var(--accent-soft); color: var(--accent-2); }
        .mt-item-sec { font-family: var(--mono); font-size: 9.5px; letter-spacing: .1em; text-transform: uppercase; color: var(--muted); margin-bottom: 5px; }
        .mt-item-exec { font-size: 13.5px; color: var(--ink-2); line-height: 1.6; margin-bottom: 18px; }
        .mt-item-exec.is-note { font-family: var(--mono); font-size: 11.5px; color: var(--muted); line-height: 1.6; }
        .mt-item-field { margin-bottom: 11px; }
        .mt-item-lbl { font-family: var(--mono); font-size: 9.5px; letter-spacing: .1em; text-transform: uppercase; color: var(--muted); margin-bottom: 3px; }
        .mt-item-val { font-size: 13px; color: var(--ink-2); }
        .mt-item-open { display: inline-flex; align-items: center; gap: 8px; margin: 2px 0 20px; padding: 9px 16px; border-radius: 9px; background: var(--ink); color: var(--bg); font-size: 13px; font-weight: 600; text-decoration: none; }
        .mt-item-open:hover { background: var(--accent); }
        .mt-item-file { font-family: var(--mono); font-size: 11px; color: var(--muted); word-break: break-all; margin-top: 4px; }
        .mt-item-div { border: 0; border-top: 1px dashed var(--rule-2); margin: 4px 0 14px; }
      `}</style>
      <button className="mt-item-back" onClick={onBack}>← {groupName || committee} meetings</button>
      <div className="mt-item-eye">{committee} · {date}</div>

      {/* 1 — the document's title, not its filename. */}
      <div className="mt-item-name">{title}</div>
      <div className="mt-item-tags">
        <span className="mt-item-tag">{(report && report.doc_type) || TYPE[ext] || "Document"}</span>
        {report && report.agenda_item &&
          <span className="mt-item-tag">Agenda item {report.agenda_item}</span>}
        {ext && <span className="mt-item-tag">{ext.toUpperCase()}</span>}
      </div>

      {/* 2 — the executive summary. */}
      <div className="mt-item-sec">Executive Summary</div>
      {summary
        ? <div className="mt-item-exec">{summary}</div>
        : <div className="mt-item-exec is-note">
            {state === "loading"
              ? "Reading the meeting record…"
              : state === "error"
              ? <>No profile on file for {committee} {date} yet — run the <span style={{ color: "var(--accent-2)" }}>ERCOT Stakeholder Meeting Profile</span> skill.</>
              : <>Not summarized yet. Run <span style={{ color: "var(--accent-2)" }}>gen_stkhdr_doc_summaries.py {committee} {date} --ai</span> to read this document.</>}
          </div>}

      {/* 3 — the full document, downloaded rather than opened in a viewer. */}
      <div className="mt-item-sec">Full Document</div>
      <a className="mt-item-open" href={(report && report.download_url) || url}
         download={file} title={`Download ${file}`}>
        <I.Globe size={15}/> Download full document
      </a>
      <div className="mt-item-file">{file}</div>

      <hr className="mt-item-div" />
      <div className="mt-item-field"><div className="mt-item-lbl">Committee</div><div className="mt-item-val">{groupName || committee}</div></div>
      <div className="mt-item-field"><div className="mt-item-lbl">Meeting date</div><div className="mt-item-val">{date}</div></div>
      <div className="mt-item-field"><div className="mt-item-lbl">Document type</div><div className="mt-item-val">{(report && report.kind) || TYPE[ext] || (ext ? ext.toUpperCase() + " file" : "Document")}</div></div>
      {report && report.sponsor &&
        <div className="mt-item-field"><div className="mt-item-lbl">Presented by</div><div className="mt-item-val">{report.sponsor}{report.company ? ` · ${report.company}` : ""}</div></div>}
    </div>
  );
}

window.MeetingTracksItemHome = MeetingTracksItemHome;

// ─── ERCOT Stakeholder Org Chart (in-app panel) ──────────────────────────────
// Native React version of the chart defined by the "ERCOT Stakeholder Org
// Chart" skill. Keep hierarchy and names in sync with that skill and with
// html/ERCOT Stakeholder Org Chart.html (the standalone copy).

// Abbreviations match the committee folders and the generated hierarchy, so
// the illustration and the navigable tree name the same things the same way.
// HR, not HRG or HR&G: HRG was merged into HR on 2026-12-13.
const EOC_BOARD_COMMITTEES = [
  ["FA", "Finance & Audit Committee"],
  ["HR", "HR & Governance Committee"],
  ["TS", "Technology & Security Committee"],
];

const EOC_TAC_GROUPS = [
  ["LLWG", "Large Load Working Group"],
  ["CFSG", "Credit Finance Sub Group"],
  ["RTCBTF", "Real-Time Co-Optimization & Batteries Task Force (winding down)"],
];

const EOC_SUBS = [
  { abbr: "PRS", name: "Protocol Revision Subcommittee", label: null, groups: [],
    emptyNote: "No standing working groups — revision drafting handled in PRS workshops" },
  { abbr: "ROS", name: "Reliability & Operations Subcommittee", label: "Working Groups", groups: [
    ["BSWG", "Black Start Working Group"],
    ["DWG", "Dynamics Working Group"],
    ["IBRWG", "Inverter-Based Resources Working Group"],
    ["MWG", "Meter Working Group"],
    ["NDSWG", "Network Data Support Working Group"],
    ["OWG", "Operations Working Group"],
    ["OTWG", "Operations Training Working Group"],
    ["PDCWG", "Performance, Disturbance & Compliance Working Group"],
    ["PLWG", "Planning Working Group"],
    ["SPWG", "System Protection Working Group"],
    ["SSWG", "Steady State Working Group"],
    ["VPWG", "Voltage Profile Working Group"],
  ]},
  { abbr: "RMS", name: "Retail Market Subcommittee", label: "Working Groups & Task Forces", groups: [
    ["TDTMS", "Texas Data Transport & MarkeTrans Services Working Group"],
    ["RMTTF", "Retail Market Training Task Force"],
  ]},
  { abbr: "WMS", name: "Wholesale Market Subcommittee", label: "Working Groups", groups: [
    ["CMWG", "Congestion Management Working Group"],
    ["DSWG", "Demand Side Working Group"],
    ["SAWG", "Supply Analysis Working Group"],
    ["WMWG", "Wholesale Market Working Group"],
  ]},
];

function EocWgRows({ items }) {
  return items.map(([abbr, name], i) => (
    <div key={i} className="eoc-wg-row">
      <span className="eoc-wg-abbr">{abbr}</span>
      <span className="eoc-wg-name">{name}</span>
    </div>
  ));
}

function ErcotOrgChart() {
  return (
    <div className="eoc-wrap">
      <style>{`
        .eoc-wrap { max-width: 980px; margin: 0 auto; padding: 40px 32px 64px; }
        .eoc-hdr { display: flex; align-items: center; gap: 14px; margin-bottom: 10px; }
        .eoc-hdr-logo { width: 40px; height: 40px; border-radius: 10px; background: var(--accent); display: grid; place-items: center; flex-shrink: 0; color: #fff; }
        .eoc-hdr-h1 { font-family: var(--serif); font-size: 24px; line-height: 1.15; color: var(--ink); }
        .eoc-hdr-sub { font-size: 12px; color: var(--muted); margin-top: 2px; }
        .eoc-rule { border: 0; border-top: 1px solid var(--rule); margin: 18px 0 22px; }
        .eoc-sec-lbl { font-family: var(--mono); font-size: 10px; letter-spacing: .12em; text-transform: uppercase; color: var(--muted); margin-bottom: 26px; }
        .eoc-org { display: flex; flex-direction: column; align-items: center; }
        .eoc-vline { width: 1px; height: 34px; background: var(--rule-2); }
        .eoc-tier { position: relative; display: flex; justify-content: center; width: 100%; }
        .eoc-hline { position: absolute; top: 50%; height: 1px; width: 30px; left: calc(50% + 122px); background: var(--rule-2); }
        .eoc-satellite { position: absolute; left: calc(50% + 152px); top: 50%; transform: translateY(-50%); border: 1px dashed var(--rule-2); border-radius: 10px; background: var(--bg-2); padding: 9px 12px; min-width: 215px; }
        .eoc-sat-eye { font-family: var(--mono); font-size: 8.5px; letter-spacing: .1em; text-transform: uppercase; color: var(--muted); margin-bottom: 5px; }
        .eoc-wg-row { display: flex; gap: 7px; padding: 1.5px 0; align-items: baseline; }
        .eoc-wg-abbr { font-family: var(--mono); font-size: 10px; font-weight: 700; color: var(--accent-2); white-space: nowrap; min-width: 52px; }
        .eoc-wg-name { font-size: 10px; color: var(--ink-2); line-height: 1.35; }
        .eoc-hbranch { position: relative; display: flex; width: 100%; }
        .eoc-hbranch::before { content: ''; position: absolute; top: 0; left: 12.5%; right: 12.5%; height: 1px; background: var(--rule-2); }
        .eoc-col { flex: 1; display: flex; flex-direction: column; align-items: center; padding: 0 7px; }
        .eoc-wg-stack { border: 1px dashed var(--rule-2); border-radius: 10px; background: var(--bg-2); padding: 9px 11px; width: 100%; max-width: 215px; }
        .eoc-wg-stack--empty { text-align: center; font-size: 10px; color: var(--muted); font-style: italic; }
        .eoc-node { border: 1px solid var(--rule-2); border-radius: 10px; background: var(--panel); padding: 13px 18px; text-align: center; position: relative; z-index: 1; }
        .eoc-abbr { font-family: var(--mono); font-size: 12.5px; font-weight: 700; color: var(--accent-2); letter-spacing: .04em; margin-bottom: 4px; }
        .eoc-name { font-size: 11.5px; color: var(--ink-2); line-height: 1.45; }
        .eoc-role { font-family: var(--mono); font-size: 9px; text-transform: uppercase; letter-spacing: .08em; color: var(--muted); margin-top: 6px; }
        .eoc-node--puct { background: var(--accent); border-color: var(--accent-2); min-width: 230px; }
        .eoc-node--puct .eoc-abbr { color: #fff; font-size: 14px; }
        .eoc-node--puct .eoc-name { color: rgba(255,255,255,.82); }
        .eoc-node--puct .eoc-role { color: rgba(255,255,255,.58); }
        .eoc-node--board { background: var(--bg-2); min-width: 230px; }
        .eoc-node--tac { border-color: var(--accent); border-width: 1.5px; min-width: 240px; }
        /* Board committees sit ON the spine, in a row above TAC, because they
           are a category peer to TAC reporting straight to the Board - not a
           sidebar of it. The rule is drawn behind the boxes (they carry
           z-index 1) to tie the three together. */
        .eoc-cmte-row { position: relative; display: flex; justify-content: center; gap: 10px; width: 100%; }
        .eoc-cmte-row::before { content: ''; position: absolute; top: 50%; left: 50%; transform: translateX(-50%); width: 430px; max-width: 86%; height: 1px; background: var(--rule-2); }
        .eoc-node--cmte { min-width: 142px; }
        .eoc-node--cmte .eoc-abbr { font-size: 12px; }
        .eoc-node--cmte .eoc-name { font-size: 10.5px; }
        .eoc-node--sub { min-width: 118px; }
        .eoc-node--sub .eoc-abbr { font-size: 12px; }
        .eoc-node--sub .eoc-name { font-size: 10.5px; }
        .eoc-note { margin-top: 48px; padding: 14px 18px; border: 1px dashed var(--rule-2); border-radius: 10px; font-size: 11.5px; color: var(--ink-2); line-height: 1.7; }
        .eoc-note-eye { font-family: var(--mono); font-size: 9.5px; letter-spacing: .08em; text-transform: uppercase; color: var(--muted); font-weight: 500; margin-bottom: 5px; }
        @media (max-width: 900px) {
          .eoc-satellite { position: static; transform: none; margin-top: 10px; }
          .eoc-hline { display: none; }
          .eoc-tier { flex-direction: column; align-items: center; }
          .eoc-hbranch { flex-direction: column; align-items: center; gap: 22px; }
          .eoc-hbranch::before { display: none; }
          .eoc-cmte-row { flex-direction: column; align-items: center; }
          .eoc-cmte-row::before { display: none; }
        }
      `}</style>

      <div className="eoc-hdr">
        <div className="eoc-hdr-logo">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
               strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>
          </svg>
        </div>
        <div>
          <div className="eoc-hdr-h1">ERCOT Stakeholder Process</div>
          <div className="eoc-hdr-sub">Organizational Chart — Revision Review Hierarchy</div>
        </div>
      </div>
      <hr className="eoc-rule"/>
      <div className="eoc-sec-lbl">Committee &amp; governance hierarchy — with working groups &amp; task forces</div>

      <div className="eoc-org">
        <div className="eoc-node eoc-node--puct">
          <div className="eoc-abbr">PUCT</div>
          <div className="eoc-name">Public Utility Commission of Texas</div>
          <div className="eoc-role">Ultimate Regulatory Authority</div>
        </div>
        <div className="eoc-vline"></div>

        <div className="eoc-tier">
          <div className="eoc-node eoc-node--board">
            <div className="eoc-abbr">Board of Directors</div>
            <div className="eoc-name">ERCOT Board of Directors</div>
            <div className="eoc-role">Final Vote on Market Rule Changes</div>
          </div>
        </div>
        <div className="eoc-vline"></div>

        {/* The board committees, on the spine above TAC. */}
        <div className="eoc-cmte-row">
          {EOC_BOARD_COMMITTEES.map(([abbr, name]) => (
            <div key={abbr} className="eoc-node eoc-node--cmte">
              <div className="eoc-abbr">{abbr}</div>
              <div className="eoc-name">{name}</div>
            </div>
          ))}
        </div>
        <div className="eoc-vline"></div>

        <div className="eoc-tier">
          <div className="eoc-node eoc-node--tac">
            <div className="eoc-abbr">TAC</div>
            <div className="eoc-name">Technical Advisory Committee</div>
            <div className="eoc-role">Reviews Proposals &amp; Recommends to Board</div>
          </div>
          <div className="eoc-hline"></div>
          <div className="eoc-satellite">
            <div className="eoc-sat-eye">TAC Working Groups &amp; Task Forces</div>
            <EocWgRows items={EOC_TAC_GROUPS} />
          </div>
        </div>
        <div className="eoc-vline"></div>

        <div className="eoc-hbranch">
          {EOC_SUBS.map(sub => (
            <div key={sub.abbr} className="eoc-col">
              <div className="eoc-vline"></div>
              <div className="eoc-node eoc-node--sub">
                <div className="eoc-abbr">{sub.abbr}</div>
                <div className="eoc-name">{sub.name}</div>
              </div>
              <div className="eoc-vline"></div>
              {sub.groups.length > 0
                ? <div className="eoc-wg-stack">
                    <div className="eoc-sat-eye">{sub.label}</div>
                    <EocWgRows items={sub.groups} />
                  </div>
                : <div className="eoc-wg-stack eoc-wg-stack--empty">{sub.emptyNote}</div>}
            </div>
          ))}
        </div>
      </div>

      <div className="eoc-note">
        <div className="eoc-note-eye">How revision requests flow</div>
        Revision requests — NPRRs, NOGRRs, PGRRs, RMGRRs, SCRs, COPMGRRs, and others — are
        submitted by market participants, ERCOT staff, or the PUCT to the relevant
        subcommittee: protocols to PRS, operating and planning guides to ROS, the retail
        market guide to RMS, and the commercial operations market guide to WMS. Working
        groups and task forces analyze issues and report to their parent subcommittee,
        which advances recommendations to TAC. TAC forwards approved revisions to the
        Board for a final vote, supported by its standing Board committees. The PUCT
        holds ultimate authority and may direct or override Board decisions on
        significant market design matters.
      </div>
    </div>
  );
}

window.ErcotOrgChart = ErcotOrgChart;

// ─── Meeting Tracks — Meeting report homepage ────────────────────────────────
// The content window for one meeting's summary report, written from the
// recording's transcript by gen_meeting_report.py and read from
//   <CMTE>/<DATE>/Quick runs/<CMTE>-<DATE> Meeting Report.json
//
// Reached two ways: the meeting date on a group homepage, and any meeting in
// the right panel's Meeting Timeline. Both land here, so the page has to stand
// on its own — it names the committee and the date rather than assuming the
// reader arrived from the group they were already looking at.
//
// A meeting with no report is the normal case, not an error: most meetings are
// not recorded, and a recorded one has no report until the 7:30 PM routine has
// been round. The empty state says which of those it is.
const MR_SECTIONS = [
  ["takeaways", "Main takeaways"],
  ["agenda",    "Agenda"],
  ["debates",   "Debates & comments"],
  ["votes",     "Voting outcomes"],
  ["docs",      "Documents"],
  ["transcript","Transcript"],
];

function mrSpeaker(p) {
  const who = (p.speaker || "").trim();
  const org = (p.affiliation || "").trim();
  if (who && org) return `${who} · ${org}`;
  return who || org || "Speaker not identified";
}

function MeetingTracksReportHome({ committee, date, groupName, onBack, onDocClick }) {
  const [data, setData] = React.useState(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState(null);

  React.useEffect(() => {
    setLoading(true); setError(null); setData(null);
    const url = `${STK_BASE}/${encodeURIComponent(committee)}/${encodeURIComponent(date)}`
      + `/Quick%20runs/${encodeURIComponent(committee + "-" + date)}%20Meeting%20Report.json`;
    fetch(url, { cache: "no-store" })
      .then(r => r.ok ? r.json() : Promise.reject(`HTTP ${r.status}`))
      .then(d => { setData(d); setLoading(false); })
      .catch(e => { setError(String(e)); setLoading(false); });
  }, [committee, date]);

  const css = `
    .mr { border: 1px solid var(--rule); background: linear-gradient(180deg, var(--panel), var(--bg-2)); border-radius: var(--radius); padding: 18px 22px 26px; box-shadow: var(--shadow-1); margin-bottom: 16px; }
    .mr-back { display: inline-flex; align-items: center; gap: 6px; font-family: var(--mono); font-size: 11px; color: var(--accent-2); cursor: pointer; background: none; border: 0; padding: 4px 0; margin-bottom: 10px; }
    .mr-back:hover { color: var(--accent); }
    .mr-eye { font-family: var(--mono); font-size: 10.5px; letter-spacing: .14em; color: var(--muted); text-transform: uppercase; }
    .mr-title { font-family: var(--serif); font-size: 26px; line-height: 1.15; margin: 2px 0 6px; font-weight: 400; color: var(--ink); }
    .mr-meta { display: flex; flex-wrap: wrap; gap: 6px 14px; font-family: var(--mono); font-size: 11px; color: var(--muted); margin-bottom: 6px; }
    .mr-meta b { color: var(--ink-2); font-weight: 600; }
    .mr-nav { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 20px; }
    .mr-nav a { font-family: var(--mono); font-size: 10.5px; text-decoration: none; color: var(--accent-2); border: 1px solid var(--rule-2); border-radius: 999px; padding: 3px 10px; }
    .mr-nav a:hover { background: var(--accent-soft); border-color: var(--accent); }
    .mr-h { font-family: var(--mono); font-size: 10.5px; letter-spacing: .14em; text-transform: uppercase; color: var(--accent-2); font-weight: 600; border-top: 1px solid var(--rule); padding-top: 14px; margin: 22px 0 10px; }
    .mr-take { margin: 0; padding: 0; list-style: none; counter-reset: mrt; }
    .mr-take li { position: relative; padding: 7px 0 7px 30px; font-size: 13.5px; line-height: 1.55; color: var(--ink); }
    .mr-take li::before { counter-increment: mrt; content: counter(mrt); position: absolute; left: 0; top: 8px; font-family: var(--mono); font-size: 10px; color: var(--accent-2); border: 1px solid var(--rule-2); border-radius: 50%; width: 18px; height: 18px; display: grid; place-items: center; }
    .mr-item { padding: 10px 0; }
    .mr-item-hd { display: flex; align-items: baseline; gap: 9px; flex-wrap: wrap; }
    .mr-num { font-family: var(--mono); font-size: 10px; font-weight: 700; color: var(--accent-2); background: var(--accent-soft); border-radius: 4px; padding: 2px 6px; flex: 0 0 auto; }
    .mr-item-t { font-size: 13.5px; font-weight: 600; color: var(--ink); }
    .mr-who { font-family: var(--mono); font-size: 10.5px; color: var(--muted); }
    .mr-body { font-size: 12.5px; line-height: 1.6; color: var(--ink-2); margin-top: 4px; }
    .mr-pos { margin: 8px 0 0; padding: 0 0 0 12px; border-left: 2px solid var(--rule-2); list-style: none; }
    .mr-pos li { padding: 4px 0; font-size: 12.5px; line-height: 1.55; color: var(--ink-2); }
    .mr-pos b { color: var(--ink); font-weight: 600; }
    .mr-out { display: inline-block; margin-top: 7px; font-family: var(--mono); font-size: 10.5px; color: var(--ink-2); background: var(--bg-2); border: 1px solid var(--rule-2); border-radius: 6px; padding: 3px 8px; }
    .mr-tbl { width: 100%; border-collapse: collapse; font-size: 12.5px; table-layout: fixed; }
    .mr-tbl th { text-align: left; font-family: var(--mono); font-size: 9.5px; letter-spacing: .1em; text-transform: uppercase; color: var(--muted); font-weight: 600; padding: 6px 8px; border-bottom: 1px solid var(--rule); }
    .mr-tbl td { padding: 8px; border-bottom: 1px solid var(--rule); color: var(--ink-2); vertical-align: top; line-height: 1.5; overflow-wrap: anywhere; }
    .mr-tbl td.i { font-family: var(--mono); font-size: 11.5px; color: var(--ink); }
    .mr-tbl col.c-item { width: 27%; }
    .mr-tbl col.c-motion { width: auto; }
    .mr-tbl col.c-result { width: 104px; }
    .mr-tbl col.c-tally { width: 92px; }
    .mr-tbl .mr-vnote { color: var(--muted); margin-top: 5px; font-size: 12px; line-height: 1.5; }
    .mr-res { font-family: var(--mono); font-size: 10px; font-weight: 700; text-transform: uppercase; border-radius: 4px; padding: 2px 7px; white-space: nowrap; }
    .mr-res.ok { background: color-mix(in oklab, #2e7d32, transparent 84%); color: #2e7d32; }
    .mr-res.no { background: color-mix(in oklab, #c62828, transparent 84%); color: #c62828; }
    .mr-res.mid { background: var(--bg-2); color: var(--ink-2); }
    .mr-acts { display: grid; gap: 8px; }
    .mr-act { border: 1px solid var(--rule-2); border-radius: 8px; background: var(--bg-2); padding: 10px 13px; }
    .mr-act-what { font-size: 13px; line-height: 1.55; color: var(--ink); }
    .mr-act-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 8px; }
    .mr-act-who, .mr-act-when { font-family: var(--mono); font-size: 10px; border-radius: 999px; padding: 2px 9px; white-space: nowrap; }
    .mr-act-who { background: var(--accent-soft); color: var(--accent-2); font-weight: 600; }
    .mr-act-when { background: var(--panel); border: 1px solid var(--rule-2); color: var(--ink-2); }
    .mr-doc { display: flex; align-items: center; gap: 9px; padding: 6px 8px; border-radius: 6px; cursor: pointer; color: var(--ink-2); }
    .mr-doc:hover { background: var(--bg-2); color: var(--ink); }
    .mr-doc-ext { font-family: var(--mono); font-size: 9px; font-weight: 700; text-transform: uppercase; padding: 2px 5px; border-radius: 4px; background: var(--accent-soft); color: var(--accent-2); min-width: 34px; text-align: center; flex: 0 0 auto; }
    .mr-doc-name { font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .mr-doc-dl { margin-left: auto; font-family: var(--mono); font-size: 10px; color: var(--accent-2); text-decoration: none; flex: 0 0 auto; }
    .mr-doc-dl:hover { color: var(--accent); }
    .mr-tr { display: flex; align-items: center; gap: 12px; border: 1px solid var(--rule-2); border-radius: 10px; padding: 12px 14px; background: var(--bg-2); }
    .mr-tr-txt { font-size: 12.5px; color: var(--ink-2); line-height: 1.5; }
    .mr-tr a { color: var(--accent-2); font-family: var(--mono); font-size: 11.5px; text-decoration: none; white-space: nowrap; }
    .mr-tr a:hover { color: var(--accent); text-decoration: underline; }
    .mr-note { font-size: 12.5px; color: var(--muted); font-family: var(--mono); padding: 24px 4px; line-height: 1.7; }
    .mr-empty { font-size: 12.5px; color: var(--muted); padding: 6px 0 2px; }
  `;

  const frame = (inner) => (
    <div className="mr">
      <style>{css}</style>
      <button className="mr-back" onClick={onBack}>← {groupName || committee}</button>
      <div className="mr-eye">Meeting report · {committee}</div>
      <h2 className="mr-title">{groupName || committee} — {date}</h2>
      {inner}
    </div>
  );

  if (loading) return frame(<div className="mr-note">Loading the meeting report…</div>);
  if (error) {
    const low = error.toLowerCase();
    return frame(
      <div className="mr-note">
        {low.includes("failed to fetch") || low.includes("networkerror")
          ? "No report loaded — open via http://localhost, not file://."
          : error.includes("404")
          ? "No report for this meeting yet. Reports are written from the "
            + "recording, so a meeting that was not recorded will never have "
            + "one; a recorded meeting gets its report in the 7:30 PM run."
          : `Could not load the report. (${error})`}
      </div>
    );
  }
  if (!data) return null;

  const src = data.source || {};
  const takeaways = data.main_takeaways || [];
  const agenda = data.agenda || [];
  const debates = data.debates || [];
  const votes = data.voting_outcomes || [];
  const docs = data.documents || [];
  const actions = data.action_items || [];

  const resultClass = (r) => {
    const s = (r || "").toLowerCase();
    if (s.includes("approv") || s.includes("pass")) return "ok";
    if (s.includes("reject") || s.includes("fail")) return "no";
    return "mid";
  };
  const empty = (what) => <div className="mr-empty">Nothing recorded for {what}.</div>;

  return frame(
    <>
      <div className="mr-meta">
        {data.meeting_time && <span><b>Start</b> {data.meeting_time}</span>}
        {src.audio_duration && <span><b>Recording</b> {src.audio_duration}</span>}
        {data.chair && <span><b>Chair</b> {data.chair}</span>}
        {data.vice_chair && <span><b>Vice chair</b> {data.vice_chair}</span>}
        {data.calendar_url && <span><a href={data.calendar_url} target="_blank" rel="noopener noreferrer" style={{ color: "var(--accent-2)", textDecoration: "none" }}>ercot.com ↗</a></span>}
      </div>

      <div className="mr-nav">
        {MR_SECTIONS.map(([id, label]) => (
          <a key={id} href={`#mr-${id}`} onClick={(e) => {
            e.preventDefault();
            const el = document.getElementById(`mr-${id}`);
            if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
          }}>{label}</a>
        ))}
      </div>

      <div className="mr-h" id="mr-takeaways">Main takeaways</div>
      {takeaways.length
        ? <ol className="mr-take">{takeaways.map((t, i) => <li key={i}>{t}</li>)}</ol>
        : empty("takeaways")}

      <div className="mr-h" id="mr-agenda">Agenda</div>
      {agenda.length ? agenda.map((a, i) => (
        <div className="mr-item" key={i}>
          <div className="mr-item-hd">
            {a.item && <span className="mr-num">{a.item}</span>}
            <span className="mr-item-t">{a.title || "Untitled item"}</span>
            {a.presenter && <span className="mr-who">{a.presenter}</span>}
          </div>
          {a.summary && <div className="mr-body">{a.summary}</div>}
        </div>
      )) : empty("the agenda")}

      <div className="mr-h" id="mr-debates">Debates & comments</div>
      {debates.length ? debates.map((d, i) => (
        <div className="mr-item" key={i}>
          <div className="mr-item-hd"><span className="mr-item-t">{d.topic || "Discussion"}</span></div>
          {d.summary && <div className="mr-body">{d.summary}</div>}
          {(d.positions || []).length > 0 && (
            <ul className="mr-pos">
              {d.positions.map((p, j) => (
                <li key={j}><b>{mrSpeaker(p)}</b> — {p.position}</li>
              ))}
            </ul>
          )}
          {d.outcome && <div className="mr-out">Outcome · {d.outcome}</div>}
        </div>
      )) : empty("debates")}

      <div className="mr-h" id="mr-votes">Voting outcomes</div>
      {votes.length ? (
        <table className="mr-tbl">
          <colgroup>
            <col className="c-item" /><col className="c-motion" />
            <col className="c-result" /><col className="c-tally" />
          </colgroup>
          <thead><tr><th>Item</th><th>Motion</th><th>Result</th><th>Tally</th></tr></thead>
          <tbody>
            {votes.map((v, i) => (
              <tr key={i}>
                <td className="i">{v.item || "—"}</td>
                <td>{v.motion || "—"}{v.notes ? <div className="mr-vnote">{v.notes}</div> : null}</td>
                <td><span className={`mr-res ${resultClass(v.result)}`}>{v.result || "not stated"}</span></td>
                <td>{v.tally || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : empty("votes")}

      {actions.length > 0 && (
        <>
          <div className="mr-h">Action items</div>
          <div className="mr-acts">
            {actions.map((a, i) => (
              <div className="mr-act" key={i}>
                <div className="mr-act-what">{a.what || "—"}</div>
                {(a.who || a.when) && (
                  <div className="mr-act-meta">
                    {a.who && <span className="mr-act-who">{a.who}</span>}
                    {a.when && <span className="mr-act-when">{a.when}</span>}
                  </div>
                )}
              </div>
            ))}
          </div>
        </>
      )}

      <div className="mr-h" id="mr-docs">Documents</div>
      {docs.length ? docs.map(d => (
        <div className="mr-doc" key={d.file} title={d.file}
             onClick={() => onDocClick && onDocClick(committee, date, d.file)}>
          <span className="mr-doc-ext">{d.ext || "?"}</span>
          <span className="mr-doc-name">{d.title || d.file}</span>
          <a className="mr-doc-dl" href={d.download_url} download
             onClick={(e) => e.stopPropagation()}>download ↓</a>
        </div>
      )) : empty("documents")}

      <div className="mr-h" id="mr-transcript">Transcript</div>
      {data.transcript && data.transcript.url ? (
        <div className="mr-tr">
          <div className="mr-tr-txt">
            The full machine transcript this report was written from
            {src.audio_duration ? `, ${src.audio_duration} of audio` : ""}
            {src.word_count ? ` and ${src.word_count.toLocaleString()} words` : ""}, with a
            timestamp on every line.
          </div>
          <a href={data.transcript.url} target="_blank" rel="noopener noreferrer">open transcript ↗</a>
        </div>
      ) : empty("the transcript")}
    </>
  );
}

window.MeetingTracksReportHome = MeetingTracksReportHome;
