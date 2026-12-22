/**
 * Renders the visual assets for the AureonCare LinkedIn newsletter.
 *
 * Same brand kit as the training-video harness (docs/demo/video-harness), so a
 * reader who meets the newsletter first and the videos second sees one system:
 * amber-to-teal rule, ink background, the wide logo, uppercase teal kicker.
 *
 * The house rule for these is *one idea per image*. A LinkedIn card is looked at
 * for about a second on a phone, so each asset carries a single claim in large
 * type with a lot of empty space around it. Resist adding a second row.
 *
 *   NODE_PATH=$(npm root -g) node docs/marketing/linkedin/build-assets.js        # all
 *   NODE_PATH=$(npm root -g) node docs/marketing/linkedin/build-assets.js v04    # one issue
 *
 * Output lands in ./assets/<issue>/ and is kept alongside the issue documents —
 * these are deliverables, and whoever schedules the post should not need a Node
 * toolchain to get at them.
 */

const fs = require('fs');
const path = require('path');

const BRAND = {
  amber: '#f0b000',
  amberLight: '#ffd24a',
  teal: '#00b0a0',
  tealLight: '#2dd4bf',
  ink: '#041016',
  slate: '#94a3b8',
  slateDim: '#64748b',
  paper: '#f8fafc',
};

BRAND.logo = 'data:image/png;base64,' + fs.readFileSync(
  path.join(__dirname, '..', '..', 'demo', 'video-harness', 'brand', 'aureoncare-logo-wide.png')
).toString('base64');

const OUT_DIR = path.join(__dirname, 'assets');
const FONT = "'Liberation Sans', 'DejaVu Sans', system-ui, sans-serif";
const APP_URL = 'app.aureoncare.tech';

/** Ink background with the same off-centre glow the video title cards use. */
const SURFACE = `radial-gradient(circle at 22% 14%, #0a3540, ${BRAND.ink} 68%)`;

/* ─────────────────────────────────────────────────────────────────────────────
 * Shared pieces
 * ────────────────────────────────────────────────────────────────────────── */

/** The amber-to-teal rule that marks every AureonCare surface. */
const rule = (width = 150) => `<div style="width:${width}px;height:6px;border-radius:99px;
  background:linear-gradient(90deg,${BRAND.amber},${BRAND.teal});"></div>`;

const kicker = (text) => `<div style="font-size:19px;font-weight:700;letter-spacing:.2em;
  text-transform:uppercase;color:${BRAND.teal};">${text}</div>`;

const headline = (text, max = 1020, size = 56) => `<div style="font-size:${size}px;font-weight:800;
  line-height:1.06;max-width:${max}px;">${text}</div>`;

const footnote = (text) => `<div style="font-size:22px;color:${BRAND.slateDim};">${text}</div>`;

const chip = (text) => `<span style="font-size:23px;color:${BRAND.slate};
  border:1px solid rgba(148,163,184,.3);border-radius:999px;padding:13px 28px;">${text}</span>`;

/** Every asset is this frame plus one idea inside it. */
const frame = (w, h, pad, body) => `
<div style="width:${w}px;height:${h}px;box-sizing:border-box;padding:${pad};
  background:${SURFACE};font-family:${FONT};color:${BRAND.paper};
  display:flex;flex-direction:column;justify-content:space-between;">${body}</div>`;

/** The standard 1200x675 body card: kicker, one idea, one footnote. */
const card = (kick, main, foot = '') =>
  frame(1200, 675, '70px 76px', `${kicker(kick)}<div>${main}</div>${footnote(foot)}`);

/** A search field with a term already typed — used by more than one issue. */
const searchField = (term) => `
  <div style="display:flex;align-items:center;gap:24px;
    border:2px solid ${BRAND.teal}66;border-radius:20px;padding:28px 34px;
    background:rgba(0,176,160,.07);">
    <svg width="34" height="34" viewBox="0 0 24 24" fill="none"
      stroke="${BRAND.tealLight}" stroke-width="2.2" stroke-linecap="round">
      <circle cx="10.5" cy="10.5" r="7"></circle><path d="M15.8 15.8 L21 21"></path>
    </svg>
    <span style="font-size:34px;color:${BRAND.paper};">${term}</span>
    <span style="width:2px;height:34px;background:${BRAND.amber};"></span>
  </div>`;

/** A recap card: the logo, three remembered things, and the video's stamp. */
const recapCard = (lines, stamp) => {
  const line = (text) => `
    <div style="display:flex;align-items:baseline;gap:22px;">
      <span style="color:${BRAND.teal};font-size:30px;">&mdash;</span>
      <span style="font-size:31px;line-height:1.35;color:#cbd5e1;">${text}</span>
    </div>`;

  return frame(1200, 675, '70px 76px', `
    <div style="display:flex;align-items:center;justify-content:space-between;">
      <img src="${BRAND.logo}" alt="AureonCare" style="height:58px;">
      ${kicker('What you just learned')}
    </div>
    <div style="display:flex;flex-direction:column;gap:34px;">
      ${rule()}
      ${lines.map(line).join('')}
    </div>
    ${footnote(stamp)}`);
};

/** Cover — 1200x627, the ratio LinkedIn crops articles and link posts to. */
const coverCard = (issue, title, sub) => frame(1200, 627, '64px 76px', `
  <div style="display:flex;align-items:center;justify-content:space-between;">
    <img src="${BRAND.logo}" alt="AureonCare" style="height:64px;">
    ${kicker(issue)}
  </div>
  <div>
    ${rule()}
    <div style="margin-top:30px;font-size:82px;font-weight:800;line-height:1.04;max-width:960px;">
      ${title}
    </div>
    <div style="margin-top:26px;font-size:27px;color:${BRAND.slate};max-width:840px;line-height:1.4;">
      ${sub}
    </div>
  </div>
  ${footnote('Health &nbsp;|&nbsp; Efficiency &nbsp;|&nbsp; Growth')}`);

/**
 * Newsletter logo — 300x300, the square mark LinkedIn shows beside the
 * newsletter name in the feed and in subscriber email. It renders at about
 * 48px there, so it is the monogram and nothing else. Shared by every issue.
 */
const logoSquare = () => `
<div style="width:300px;height:300px;box-sizing:border-box;background:${SURFACE};
  font-family:${FONT};display:flex;flex-direction:column;align-items:center;
  justify-content:center;gap:22px;">
  <div style="font-size:150px;font-weight:800;line-height:1;
    background:linear-gradient(135deg,${BRAND.amber} 8%,${BRAND.teal} 82%);
    -webkit-background-clip:text;-webkit-text-fill-color:transparent;">A</div>
  ${rule(96)}
</div>`;

/**
 * A statement card: one sentence, nothing else. Used where an issue turns on a
 * single rule worth remembering rather than on a list.
 */
const statementCard = (kick, statement, sub) => frame(1200, 675, '70px 76px', `
  ${kicker(kick)}
  <div>
    <div style="font-size:66px;font-weight:800;line-height:1.08;max-width:1000px;">${statement}</div>
    <div style="margin-top:34px;font-size:27px;color:${BRAND.slate};line-height:1.45;max-width:900px;">
      ${sub}
    </div>
  </div>
  ${rule()}`);

/**
 * Closing call to action. One destination, nothing competing with it, and the
 * founding-partner line where the tagline used to sit — it is the last thing
 * read, and it is substantive where the tagline was decorative.
 */
const ctaCard = (line) => frame(1200, 675, '70px 76px', `
  <img src="${BRAND.logo}" alt="AureonCare" style="height:62px;align-self:flex-start;">
  <div>
    ${rule()}
    <div style="margin-top:30px;font-size:38px;color:${BRAND.slate};line-height:1.35;max-width:1040px;">
      ${line}
    </div>
    <div style="margin-top:34px;font-size:64px;font-weight:800;
      background:linear-gradient(90deg,${BRAND.amberLight} 6%,${BRAND.tealLight} 78%);
      -webkit-background-clip:text;-webkit-text-fill-color:transparent;">${APP_URL}</div>
  </div>
  <span style="align-self:flex-start;font-size:24px;font-weight:700;color:${BRAND.ink};
    background:${BRAND.amber};border-radius:999px;padding:15px 32px;">
    Now onboarding our first clinics and hospitals
  </span>`);

/** Two or three labelled columns with a coloured bar above each. */
const columns = (items) => `
  <div style="display:flex;gap:44px;margin-top:56px;">
    ${items.map(([label, note, accent]) => `
      <div style="flex:1;display:flex;flex-direction:column;gap:20px;">
        <div style="height:8px;width:88px;border-radius:99px;background:${accent};"></div>
        <div style="font-size:31px;font-weight:700;">${label}</div>
        <div style="font-size:22px;color:${BRAND.slate};line-height:1.4;">${note}</div>
      </div>`).join('')}
  </div>`;

/* ─────────────────────────────────────────────────────────────────────────────
 * Issue 01 — Find your way around AureonCare (video V01)
 * ────────────────────────────────────────────────────────────────────────── */

const v01 = {
  '01-cover.png': { w: 1200, h: 627, html: () => coverCard(
    'Issue 01',
    'Find your way<br>around AureonCare',
    'Three panes, one search box, and the two-click rule.'
  ) },

  '02-three-panes.png': { w: 1200, h: 675, html: () => {
    const pane = (n, label, note, flex, accent) => `
      <div style="flex:${flex};display:flex;flex-direction:column;gap:18px;">
        <div style="height:150px;border-radius:20px;border:2px solid ${accent}33;
          background:${accent}14;display:flex;align-items:flex-start;padding:22px;">
          <span style="width:46px;height:46px;border-radius:999px;background:${accent};
            color:${BRAND.ink};font-size:24px;font-weight:800;display:flex;
            align-items:center;justify-content:center;">${n}</span>
        </div>
        <div style="font-size:30px;font-weight:700;">${label}</div>
        <div style="font-size:21px;color:${BRAND.slate};line-height:1.35;">${note}</div>
      </div>`;

    return card('The layout', `
      ${headline('Every screen is three panes')}
      <div style="display:flex;gap:34px;margin-top:52px;align-items:flex-start;">
        ${pane(1, 'Workspace', 'Home, Scheduling,<br>Patients, Billing', 3, BRAND.amber)}
        ${pane(2, 'Module', 'What lives inside<br>the workspace', 4, BRAND.teal)}
        ${pane(3, 'The work', 'The calendar, the chart,<br>the claim', 6, BRAND.tealLight)}
      </div>`,
      'Directions always read <span style="color:' + BRAND.amberLight + ';">workspace &#9656; module</span>');
  } },

  '03-universal-search.png': { w: 1200, h: 675, html: () => card('Universal search', `
    ${headline('One box reaches<br>the whole practice', 860)}
    <div style="margin-top:52px;">${searchField('Sarah')}</div>
    <div style="display:flex;gap:18px;margin-top:34px;">
      ${chip('Patients')} ${chip('Appointments')} ${chip('Claims')} ${chip('Tasks')}
    </div>`,
    'Results are grouped by what they are &mdash; pick one and you are on the record') },

  '04-top-bar.png': { w: 1200, h: 675, html: () => {
    const ICON = {
      bell: '<path d="M6 9a6 6 0 1 1 12 0c0 5 2 6 2 6H4s2-1 2-6Z"></path><path d="M10.5 20a1.8 1.8 0 0 0 3 0"></path>',
      help: '<circle cx="12" cy="12" r="9"></circle><path d="M9.4 9.2a2.7 2.7 0 1 1 3.3 3.1v1.6"></path><path d="M12.7 17.2h.01"></path>',
      theme: '<path d="M20 13.4A8 8 0 1 1 10.6 4a6.6 6.6 0 0 0 9.4 9.4Z"></path>',
    };
    const tool = (icon, label, note) => `
      <div style="flex:1;display:flex;flex-direction:column;gap:20px;">
        <div style="width:78px;height:78px;border-radius:22px;display:flex;align-items:center;
          justify-content:center;background:rgba(0,176,160,.12);border:1px solid ${BRAND.teal}3d;">
          <svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="${BRAND.tealLight}"
            stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${icon}</svg>
        </div>
        <div style="font-size:29px;font-weight:700;">${label}</div>
        <div style="font-size:21px;color:${BRAND.slate};line-height:1.4;">${note}</div>
      </div>`;

    return card('The top bar', `
      ${headline('Three tools you use every day')}
      <div style="display:flex;gap:44px;margin-top:56px;">
        ${tool(ICON.bell, 'Notifications', 'Denied claims, portal<br>messages, posted payments')}
        ${tool(ICON.help, 'Help', 'Guides for the module<br>you are standing in')}
        ${tool(ICON.theme, 'Theme', 'Dark or light, to suit<br>the room you work in')}
      </div>`,
      'The AI assistant sits alongside them &mdash; same bar, every screen');
  } },

  '05-recap.png': { w: 1200, h: 675, html: () => recapCard([
    'Pane 1 is the workspace, pane 2 the module, pane 3 the work',
    'Universal search jumps to a patient, appointment or claim',
    'Notifications, help and the theme switch live in the top bar',
  ], 'Video 1 of 8 &nbsp;&middot;&nbsp; 2 min 42 s &nbsp;&middot;&nbsp; AureonCare Getting Started') },

  '06-cta.png': { w: 1200, h: 675, html: () => ctaCard(
    'Walk the three panes in a workspace of your own.') },
};

/* ─────────────────────────────────────────────────────────────────────────────
 * Issue 02 — Register a new patient (video V02)
 * ────────────────────────────────────────────────────────────────────────── */

const v02 = {
  '01-cover.png': { w: 1200, h: 627, html: () => coverCard(
    'Issue 02',
    'Register a<br>new patient',
    'Three fields at the desk decide what works a month later.'
  ) },

  /* The heart of the issue: what each field is actually for. */
  '02-downstream.png': { w: 1200, h: 675, html: () => {
    const row = (field, accent, consequence) => `
      <div style="display:flex;align-items:center;gap:28px;">
        <span style="flex:0 0 250px;font-size:27px;font-weight:700;color:${BRAND.ink};
          background:${accent};border-radius:999px;padding:14px 0;text-align:center;">${field}</span>
        <svg width="34" height="20" viewBox="0 0 34 20" fill="none" stroke="${BRAND.slateDim}"
          stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex:0 0 auto;">
          <path d="M1 10h30"></path><path d="M24 3l8 7-8 7"></path>
        </svg>
        <span style="font-size:26px;color:${BRAND.slate};line-height:1.35;">${consequence}</span>
      </div>`;

    return card('What matters later', `
      ${headline('Three fields, three consequences')}
      <div style="display:flex;flex-direction:column;gap:32px;margin-top:52px;">
        ${row('Insurance', BRAND.amber, 'Claims are built from it. Blank bills as self-pay.')}
        ${row('Email', BRAND.teal, 'This is the portal invitation. Get it right at the desk.')}
        ${row('MRN', BRAND.tealLight, 'Generated for you the moment you save. Never typed.')}
      </div>`,
      'Everything else on the form can follow later');
  } },

  '03-one-form.png': { w: 1200, h: 675, html: () => card('The form', `
    ${headline('One form, four short sections')}
    <div style="display:flex;gap:18px;margin-top:56px;flex-wrap:wrap;">
      ${chip('Identity')} ${chip('Contact')} ${chip('Insurance')} ${chip('Emergency contact')}
    </div>
    <div style="margin-top:44px;font-size:29px;color:${BRAND.slate};line-height:1.45;max-width:940px;">
      Required fields are marked. The rest can follow later.
    </div>`,
    'AureonCare confirms before it writes a new record') },

  '04-find-again.png': { w: 1200, h: 675, html: () => card('Finding them again', `
    ${headline('Search takes<br>whatever you have', 860)}
    <div style="margin-top:52px;">${searchField('Marchetti')}</div>
    <div style="display:flex;gap:18px;margin-top:34px;">
      ${chip('Name')} ${chip('MRN')} ${chip('Email')} ${chip('Phone')}
    </div>`,
    'The record joins the register the moment you save, with an MRN assigned') },

  '05-recap.png': { w: 1200, h: 675, html: () => recapCard([
    'Patients &#9656; Electronic Health Records &#9656; New Patient',
    'Insurance drives claims; email drives the portal; the MRN is automatic',
    'Search by name, MRN, email or phone to find the record again',
  ], 'Video 2 of 8 &nbsp;&middot;&nbsp; 2 min 26 s &nbsp;&middot;&nbsp; AureonCare Getting Started') },

  '06-cta.png': { w: 1200, h: 675, html: () => ctaCard(
    'Register your first patient in your own workspace.') },
};

/* ─────────────────────────────────────────────────────────────────────────────
 * Issue 03 — Book an appointment (video V03)
 * ────────────────────────────────────────────────────────────────────────── */

const v03 = {
  '01-cover.png': { w: 1200, h: 627, html: () => coverCard(
    'Issue 03',
    'Book an<br>appointment',
    'Four questions, and one rule about the clock.'
  ) },

  /* The booking form, reduced to the four things it actually asks. */
  '02-four-questions.png': { w: 1200, h: 675, html: () => {
    const q = (label, text) => `
      <div style="display:flex;align-items:baseline;gap:26px;">
        <span style="flex:0 0 210px;font-size:29px;font-weight:800;color:${BRAND.amberLight};">${label}</span>
        <span style="flex:0 0 2px;align-self:stretch;background:rgba(148,163,184,.25);"></span>
        <span style="font-size:25px;color:${BRAND.slate};line-height:1.35;">${text}</span>
      </div>`;

    return card('Booking', `
      ${headline('Every booking answers<br>four questions', 900)}
      <div style="display:flex;flex-direction:column;gap:28px;margin-top:48px;">
        ${q('Who', 'The patient. The MRN disambiguates namesakes.')}
        ${q('What', 'The appointment type.')}
        ${q('With whom', 'Only providers who work that day are offered.')}
        ${q('When', 'Pick the slot. The duration follows the type.')}
      </div>`,
      'A one-line reason is what the clinician reads before the patient walks in');
  } },

  '03-type-not-clock.png': { w: 1200, h: 675, html: () => statementCard(
    'The one rule',
    'Change the type,<br>not the clock',
    'The appointment type sets the duration for you, and marks whether the visit '
    + 'is virtual. Override the clock by hand and you have taught the calendar '
    + 'something that is not true.') },

  '04-three-views.png': { w: 1200, h: 675, html: () => card('The same diary, three ways', `
    ${headline('Day, week, list')}
    ${columns([
      ['Day', 'Working the desk<br>hour by hour', BRAND.amber],
      ['Week', 'Spotting the gaps<br>worth filling', BRAND.teal],
      ['List', 'The diary as a searchable<br>table &mdash; change or cancel here', BRAND.tealLight],
    ])}`,
    'Cancel a booking, never delete it &mdash; deleting erases the history') },

  '05-recap.png': { w: 1200, h: 675, html: () => recapCard([
    'Scheduling &#9656; Calendar &#9656; New Appointment',
    'The type sets the duration and marks a visit as telehealth',
    'Day, week and list show the same appointments three ways',
  ], 'Video 3 of 8 &nbsp;&middot;&nbsp; 2 min 25 s &nbsp;&middot;&nbsp; AureonCare Getting Started') },

  '06-cta.png': { w: 1200, h: 675, html: () => ctaCard(
    'Book your first appointment in your own workspace.') },
};

/* ─────────────────────────────────────────────────────────────────────────────
 * Issue 04 — Read your day on the dashboard (video V04)
 * ────────────────────────────────────────────────────────────────────────── */

const v04 = {
  '01-cover.png': { w: 1200, h: 627, html: () => coverCard(
    'Issue 04',
    'Read your day<br>on the dashboard',
    'Four live numbers, and a click straight into the work.'
  ) },

  /* What the four tiles actually count. */
  '02-four-tiles.png': { w: 1200, h: 675, html: () => {
    const tile = (label, accent) => `
      <div style="flex:1;border-radius:20px;border:1px solid ${accent}3d;
        background:${accent}12;padding:30px 26px;display:flex;flex-direction:column;gap:22px;">
        <div style="height:8px;width:56px;border-radius:99px;background:${accent};"></div>
        <div style="font-size:25px;font-weight:700;line-height:1.25;">${label}</div>
      </div>`;

    return card('The tiles', `
      ${headline('Four numbers, counted live')}
      <div style="display:flex;gap:24px;margin-top:56px;">
        ${tile("Today's<br>appointments", BRAND.amber)}
        ${tile('Active<br>patients', BRAND.teal)}
        ${tile('Open<br>tasks', BRAND.tealLight)}
        ${tile('Revenue<br>this month', BRAND.amberLight)}
      </div>`,
      'Home &#9656; Dashboard &mdash; the practice at a glance');
  } },

  '03-not-a-report.png': { w: 1200, h: 675, html: () => statementCard(
    'What they are',
    'Not a report<br>you run',
    'These are the current state of the practice, and they move as the day does. '
    + 'Nothing to generate, nothing to schedule, no date range to pick.') },

  '04-launchpad.png': { w: 1200, h: 675, html: () => card('From number to work', `
    ${headline('Every card opens the<br>module behind it', 900)}
    ${columns([
      ['Click a tile', 'You land in the module itself,<br>ready to work rather than to read', BRAND.amber],
      ['Quick Actions', 'Start a patient, an appointment<br>or a claim without hunting', BRAND.teal],
    ])}`,
    'One click, no navigation') },

  '05-recap.png': { w: 1200, h: 675, html: () => recapCard([
    'Home &#9656; Dashboard is the practice at a glance',
    'Each tile counts something live, not a report you run',
    'Click a card and you land in the module, ready to work',
  ], 'Video 4 of 8 &nbsp;&middot;&nbsp; 1 min 49 s &nbsp;&middot;&nbsp; AureonCare Getting Started') },

  '06-cta.png': { w: 1200, h: 675, html: () => ctaCard(
    'Read your own day on your own dashboard.') },
};

/* ─────────────────────────────────────────────────────────────────────────────
 * Issue 05 — Document a visit (video V05)
 * ────────────────────────────────────────────────────────────────────────── */

const v05 = {
  '01-cover.png': { w: 1200, h: 627, html: () => coverCard(
    'Issue 05',
    'Document<br>a visit',
    'Read before you write &mdash; and remember the second reader.'
  ) },

  /* The three tabs a clinician reads before touching the keyboard. */
  '02-read-first.png': { w: 1200, h: 675, html: () => {
    const tab = (label, note, accent, lead) => `
      <div style="flex:1;display:flex;flex-direction:column;">
        <div style="border-radius:16px 16px 0 0;border:1px solid ${accent}3d;border-bottom:none;
          background:${accent}${lead ? '1f' : '10'};padding:20px 24px;font-size:26px;font-weight:700;
          color:${lead ? BRAND.paper : '#cbd5e1'};">${label}</div>
        <div style="height:5px;background:${accent};opacity:${lead ? 1 : 0.45};"></div>
        <div style="padding:24px 24px 0;font-size:21px;color:${BRAND.slate};line-height:1.4;">${note}</div>
      </div>`;

    return card('Before you write', `
      ${headline('Read the chart first')}
      <div style="display:flex;gap:22px;margin-top:54px;align-items:flex-start;">
        ${tab('Patient Chart', 'Demographics, medical<br>history, allergies', BRAND.amber, true)}
        ${tab('Diagnoses', 'The active problem list &mdash;<br>what you are treating', BRAND.teal)}
        ${tab('Records', 'Notes from previous<br>visits, newest first', BRAND.tealLight)}
      </div>`,
      'Patient History is the longitudinal chart &mdash; every visit, not just today&rsquo;s');
  } },

  '03-allergies-first.png': { w: 1200, h: 675, html: () => statementCard(
    'The one rule',
    'Read the allergies<br>first. Always.',
    'They sit on the Patient Chart tab, alongside demographics and medical '
    + 'history. It is the first thing to look at and the last thing you want '
    + 'to find out afterwards.') },

  /* The thesis: everything written here has two audiences. */
  '04-two-readers.png': { w: 1200, h: 675, html: () => card('Who reads it', `
    ${headline('What you save has<br>two readers', 880)}
    ${columns([
      ['The care team', 'One record, visible to everyone<br>treating this patient, immediately', BRAND.amber],
      ['The patient', 'Records, diagnoses and prescriptions<br>appear in their portal', BRAND.teal],
    ])}`,
    'So write for both of them') },

  '05-recap.png': { w: 1200, h: 675, html: () => recapCard([
    'Patients &#9656; Patient History is the chart across every visit',
    'Read allergies, diagnoses and previous records before you write',
    'What you save reaches the care team and the patient&rsquo;s portal',
  ], 'Video 5 of 8 &nbsp;&middot;&nbsp; 2 min 20 s &nbsp;&middot;&nbsp; AureonCare Getting Started') },

  '06-cta.png': { w: 1200, h: 675, html: () => ctaCard(
    'Open a chart and document a visit in your own workspace.') },
};

/* ─────────────────────────────────────────────────────────────────────────────
 * Issue 06 — Run a telehealth visit (video V06)
 * ────────────────────────────────────────────────────────────────────────── */

const v06 = {
  '01-cover.png': { w: 1200, h: 627, html: () => coverCard(
    'Issue 06',
    'Run a<br>telehealth visit',
    'Built from the booking, so nothing gets retyped.'
  ) },

  /* The session inherits everything the appointment already knows. */
  '02-from-the-booking.png': { w: 1200, h: 675, html: () => card('Creating the session', `
    ${headline('The session is built<br>from the booking', 900)}
    <div style="display:flex;gap:18px;margin-top:54px;">
      ${chip('Patient')} ${chip('Provider')} ${chip('Time')}
    </div>
    <div style="margin-top:40px;font-size:29px;color:${BRAND.slate};line-height:1.45;max-width:920px;">
      All three are already right, because they came from the appointment.
    </div>`,
    'Clinical &#9656; Telehealth &mdash; the banner names the connected platform') },

  '03-consent-before.png': { w: 1200, h: 675, html: () => statementCard(
    'Consent',
    'Before the call,<br>not during it',
    'Attach a consent form when you create the session and it lands in the '
    + 'patient&rsquo;s portal ahead of time &mdash; so the first two minutes of '
    + 'the visit are not spent on paperwork.') },

  '04-two-ways-in.png': { w: 1200, h: 675, html: () => card('Scheduled or instant', `
    ${headline('Two ways into a call')}
    ${columns([
      ['Scheduled', 'From a booked appointment. Sits under<br>Upcoming Sessions with its join link', BRAND.amber],
      ['Instant', 'A room immediately, with no booking<br>behind it. For the unplanned', BRAND.teal],
    ])}`,
    'Joining marks the session in progress, so the team can see you are in it') },

  '05-recap.png': { w: 1200, h: 675, html: () => recapCard([
    'Clinical &#9656; Telehealth, with the connected platform named in the banner',
    'A session built from a booking already has the patient, provider and time',
    'Attach consent before the call; Instant covers the unplanned',
  ], 'Video 6 of 8 &nbsp;&middot;&nbsp; 2 min 19 s &nbsp;&middot;&nbsp; AureonCare Getting Started') },

  '06-cta.png': { w: 1200, h: 675, html: () => ctaCard(
    'Create a telehealth session in your own workspace.') },
};

/* ─────────────────────────────────────────────────────────────────────────────
 * Issue 07 — Create and submit a claim (video V07)
 * ────────────────────────────────────────────────────────────────────────── */

const v07 = {
  '01-cover.png': { w: 1200, h: 627, html: () => coverCard(
    'Issue 07',
    'Create and<br>submit a claim',
    'What you are billing, why, and the check payers run on both.'
  ) },

  /* The queue, read by status. Denial gets the brand's attention colour. */
  '02-four-statuses.png': { w: 1200, h: 675, html: () => {
    /* A hollow dot reads as "in flight", a solid one as "settled". */
    const status = (label, note, accent, hollow) => `
      <div style="flex:1;border-radius:20px;border:1px solid ${accent}3d;
        background:${accent}12;padding:28px 24px;display:flex;flex-direction:column;gap:18px;">
        <div style="width:16px;height:16px;border-radius:999px;box-sizing:border-box;
          ${hollow ? `border:4px solid ${accent};` : `background:${accent};`}"></div>
        <div style="font-size:27px;font-weight:700;">${label}</div>
        <div style="font-size:20px;color:${BRAND.slate};line-height:1.35;">${note}</div>
      </div>`;

    return card('The queue', `
      ${headline('Status is the whole story')}
      <div style="display:flex;gap:22px;margin-top:54px;">
        ${status('Draft', 'Not sent yet', BRAND.slate, true)}
        ${status('Submitted', 'Waiting on<br>the payer', BRAND.tealLight, true)}
        ${status('Paid', 'Settled', BRAND.teal)}
        ${status('Denied', 'Needs work', BRAND.amber)}
      </div>`,
      'Billing &#9656; Claims &mdash; every claim, and where it has got to');
  } },

  '03-what-and-why.png': { w: 1200, h: 675, html: () => statementCard(
    'The one rule',
    'The procedure is what.<br>The diagnosis is why.',
    'Payers check that the two agree. Codes are searched rather than remembered '
    + '&mdash; type the code or the words and pick from the list &mdash; but '
    + 'picking a pair that does not hang together is what gets a claim denied.',
  ) },

  '04-draft-then-send.png': { w: 1200, h: 675, html: () => card('Submitting', `
    ${headline('Nothing leaves until<br>you send it', 900)}
    ${columns([
      ['Created as a draft', 'Nothing has gone anywhere.<br>Drafts are safe to fix', BRAND.amber],
      ['Submit EDI 837', 'Sends it to the clearinghouse<br>in the format payers expect', BRAND.teal],
    ])}`,
    'It comes back paid, or denied with a reason &mdash; and a denial goes straight to the Denials queue') },

  '05-recap.png': { w: 1200, h: 675, html: () => recapCard([
    'Billing &#9656; Claims is the money pipeline, read by status',
    'Pick the patient and the claim inherits their insurance',
    'Code it, check it as a draft, then Submit EDI 837',
  ], 'Video 7 of 8 &nbsp;&middot;&nbsp; 2 min 21 s &nbsp;&middot;&nbsp; AureonCare Getting Started') },

  '06-cta.png': { w: 1200, h: 675, html: () => ctaCard(
    'Build and submit a claim in your own workspace.') },
};

/* ─────────────────────────────────────────────────────────────────────────────
 * Issue 08 — What your patients see (video V08) — last of Wave 1
 * ────────────────────────────────────────────────────────────────────────── */

const v08 = {
  '01-cover.png': { w: 1200, h: 627, html: () => coverCard(
    'Issue 08',
    'What your<br>patients see',
    'Not a preview of the portal. Their whole app.'
  ) },

  '02-not-a-preview.png': { w: 1200, h: 675, html: () => statementCard(
    'Whose screen this is',
    'Not a staff preview.<br>Their whole app.',
    'The video is recorded signed in as the patient, not looking at a patient '
    + 'view from inside the practice. What is on screen is everything they have '
    + '&mdash; and everything they do not.') },

  /* The four things a patient opens the portal to look at. */
  '03-what-they-see.png': { w: 1200, h: 675, html: () => {
    const tile = (label, note, accent) => `
      <div style="flex:1;border-radius:20px;border:1px solid ${accent}3d;
        background:${accent}12;padding:28px 24px;display:flex;flex-direction:column;gap:18px;">
        <div style="height:8px;width:52px;border-radius:99px;background:${accent};"></div>
        <div style="font-size:26px;font-weight:700;">${label}</div>
        <div style="font-size:20px;color:${BRAND.slate};line-height:1.35;">${note}</div>
      </div>`;

    return card('Their side', `
      ${headline('Four tabs, and no training')}
      <div style="display:flex;gap:22px;margin-top:54px;">
        ${tile('Appointments', 'What is next, and<br>what has been', BRAND.amber)}
        ${tile('Diagnoses', 'The problem list in<br>plain terms, with dates', BRAND.teal)}
        ${tile('Prescriptions', 'Active doses, and<br>refills remaining', BRAND.tealLight)}
        ${tile('Records', 'The visit notes you<br>save in the chart', BRAND.amberLight)}
      </div>`,
      'Most of the calls a front desk takes are answered on these four screens');
  } },

  /* Forms go out and come back — the only two-way surface in the portal. */
  '04-forms-round-trip.png': { w: 1200, h: 675, html: () => {
    const arrow = `
      <svg width="40" height="20" viewBox="0 0 40 20" fill="none" stroke="${BRAND.slateDim}"
        stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
        style="flex:0 0 auto;align-self:flex-start;margin-top:11px;">
        <path d="M1 10h36"></path><path d="M30 3l8 7-8 7"></path>
      </svg>`;
    const step = (n, label, accent) => `
      <div style="flex:1;display:flex;flex-direction:column;gap:18px;">
        <span style="width:42px;height:42px;border-radius:999px;background:${accent};
          color:${BRAND.ink};font-size:22px;font-weight:800;display:flex;
          align-items:center;justify-content:center;">${n}</span>
        <div style="font-size:26px;font-weight:700;line-height:1.25;">${label}</div>
      </div>`;

    return card('Forms', `
      ${headline('Paperwork that comes<br>back on its own', 900)}
      <div style="display:flex;gap:20px;margin-top:56px;">
        ${step(1, 'You request<br>the form', BRAND.amber)}
        ${arrow}
        ${step(2, 'They complete it<br>at home', BRAND.teal)}
        ${arrow}
        ${step(3, 'It arrives back<br>on the chart', BRAND.tealLight)}
      </div>`,
      'Intake and consent, without a clipboard in the waiting room');
  } },

  '05-recap.png': { w: 1200, h: 675, html: () => recapCard([
    'The portal is the patient&rsquo;s own app, not a staff preview',
    'They see appointments, diagnoses, prescriptions and your records',
    'Forms requested there come back onto the chart once completed',
  ], 'Video 8 of 8 &nbsp;&middot;&nbsp; 1 min 56 s &nbsp;&middot;&nbsp; AureonCare Getting Started') },

  '06-cta.png': { w: 1200, h: 675, html: () => ctaCard(
    'See the portal from your patients&rsquo; side, in your own workspace.') },
};

/* ─────────────────────────────────────────────────────────────────────────────
 * Issue 09 — Get a pre-authorization approved (video V09) — first of Wave 2
 * ────────────────────────────────────────────────────────────────────────── */

const v09 = {
  '01-cover.png': { w: 1200, h: 627, html: () => coverCard(
    'Issue 09',
    'Get a pre-auth<br>approved',
    'The one billing step that happens before the work.'
  ) },

  '02-before-the-visit.png': { w: 1200, h: 675, html: () => statementCard(
    'Why it comes first',
    'The work is already<br>done when the<br>refusal arrives',
    'Every other billing step happens after the service. This one is the '
    + 'exception, and that is the whole reason it exists &mdash; a denial here '
    + 'costs a phone call, a denial later costs the visit.') },

  /* Three statuses, and what each one actually means for the day. */
  '03-three-statuses.png': { w: 1200, h: 675, html: () => {
    const status = (label, note, accent, hollow) => `
      <div style="flex:1;border-radius:20px;border:1px solid ${accent}3d;
        background:${accent}12;padding:30px 26px;display:flex;flex-direction:column;gap:20px;">
        <div style="width:16px;height:16px;border-radius:999px;box-sizing:border-box;
          ${hollow ? `border:4px solid ${accent};` : `background:${accent};`}"></div>
        <div style="font-size:29px;font-weight:700;">${label}</div>
        <div style="font-size:21px;color:${BRAND.slate};line-height:1.35;">${note}</div>
      </div>`;

    return card('The queue', `
      ${headline('Three answers, three<br>different days', 900)}
      <div style="display:flex;gap:24px;margin-top:54px;">
        ${status('Pending', 'Waiting on<br>the payer', BRAND.tealLight, true)}
        ${status('Approved', 'Good to go', BRAND.teal)}
        ${status('Denied', 'Needs another<br>route', BRAND.amber)}
      </div>`,
      'Billing &#9656; Pre-Authorizations &mdash; asking the payer to agree first');
  } },

  /* The three fields that decide which answer you get. */
  '04-what-decides-it.png': { w: 1200, h: 675, html: () => {
    const row = (label, text) => `
      <div style="display:flex;align-items:baseline;gap:26px;">
        <span style="flex:0 0 240px;font-size:27px;font-weight:800;color:${BRAND.amberLight};">${label}</span>
        <span style="flex:0 0 2px;align-self:stretch;background:rgba(148,163,184,.25);"></span>
        <span style="font-size:24px;color:${BRAND.slate};line-height:1.35;">${text}</span>
      </div>`;

    return card('The request', `
      ${headline('Three fields decide<br>the answer', 900)}
      <div style="display:flex;flex-direction:column;gap:30px;margin-top:50px;">
        ${row('The service', 'In the payer&rsquo;s language, not shorthand.<br>A vague description is a slow decision.')}
        ${row('The diagnosis', 'Why the service is needed. Searched<br>from the code set, never typed.')}
        ${row('What you tried', 'The box a reviewer actually reads.')}
      </div>`,
      'Approved gives you an authorization number &mdash; it goes on the claim');
  } },

  '05-recap.png': { w: 1200, h: 675, html: () => recapCard([
    'Billing &#9656; Pre-Authorizations, read by status',
    'Describe the service in the payer&rsquo;s language; the diagnosis says why',
    'Approval returns a number &mdash; put it on the claim or the claim is denied',
  ], 'Wave 2, video 1 of 8 &nbsp;&middot;&nbsp; 2 min 32 s &nbsp;&middot;&nbsp; AureonCare') },

  '06-cta.png': { w: 1200, h: 675, html: () => ctaCard(
    'Raise a pre-authorization in your own workspace.') },
};

const ISSUES = { v01, v02, v03, v04, v05, v06, v07, v08, v09 };

/** Shared across issues, so it sits at the root of assets/ rather than in one. */
const SHARED = { 'newsletter-logo.png': { w: 300, h: 300, html: logoSquare } };

/* ─────────────────────────────────────────────────────────────────────────── */

function loadPlaywright() {
  for (const name of ['playwright', 'playwright-core']) {
    try {
      return require(name);
    } catch (_) { /* keep looking */ }
  }
  throw new Error('Playwright not found. npm i -g playwright, then run with NODE_PATH=$(npm root -g).');
}

async function shoot(browser, asset, file) {
  const page = await browser.newPage({
    viewport: { width: asset.w, height: asset.h },
    deviceScaleFactor: 2,
  });
  await page.setContent(
    `<body style="margin:0;background:${BRAND.ink};">${asset.html()}</body>`,
    { waitUntil: 'load' }
  );
  await page.waitForTimeout(250);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await page.screenshot({ path: file, clip: { x: 0, y: 0, width: asset.w, height: asset.h } });
  await page.close();
  console.log(`  ${path.relative(OUT_DIR, file).padEnd(28)} ${asset.w}x${asset.h} @2x`);
}

async function main() {
  const wanted = process.argv.slice(2).filter((a) => !a.startsWith('-'));
  const issues = wanted.length ? wanted : Object.keys(ISSUES);

  for (const id of issues) {
    if (!ISSUES[id]) {
      console.error(`Unknown issue "${id}". Known: ${Object.keys(ISSUES).join(', ')}`);
      process.exit(1);
    }
  }

  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({ args: ['--no-sandbox', '--force-color-profile=srgb'] });
  let count = 0;

  // The shared mark is cheap and only rendered when everything is being rebuilt.
  if (!wanted.length) {
    for (const [name, asset] of Object.entries(SHARED)) {
      await shoot(browser, asset, path.join(OUT_DIR, name));
      count += 1;
    }
  }

  for (const id of issues) {
    for (const [name, asset] of Object.entries(ISSUES[id])) {
      await shoot(browser, asset, path.join(OUT_DIR, id, name));
      count += 1;
    }
  }

  await browser.close();
  console.log(`\n${count} assets written to ${path.relative(process.cwd(), OUT_DIR)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
