// Pure versions of the two decision steps in workflows/clay-hubspot-sync.json
// ("Normalize Clay Row" and "Plan Company Write"), so they can be tested
// without n8n or HubSpot. Keep them in step with the Code nodes.

// Fields that are refreshed from every new signal. Any other field
// (for example a company name edited by hand in HubSpot) is only filled when empty.
const REFRESH_FIELDS = [
  'fit_grade', 'fit_score', 'signal_date', 'top_problem', 'job_url', 'open_role',
  'location_policy', 'apply_method', 'apply_target', 'posted_date', 'post_age_days'
];

const clean = v => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return String(v.response !== undefined ? v.response : JSON.stringify(v)).trim();
  return String(v).trim();
};

const parse = x => {
  if (typeof x !== 'string') return x;
  try { return JSON.parse(x); } catch (e) { throw new Error('Clay body is not valid JSON'); }
};

// Turns one webhook body from Clay into a company record and an optional contact.
function normalizeRow(raw) {
  let b = parse(raw && raw.body !== undefined ? raw.body : raw);
  if (b && b.payload !== undefined) b = parse(b.payload);
  if (b && b['JSON Output'] !== undefined) b = parse(b['JSON Output']);
  const domain = clean(b.domain).toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];
  if (!domain) throw new Error('Row has no domain: ' + clean(b.company_name));
  const email = clean(b.email).toLowerCase();
  const age = clean(b.post_age_days);
  const company = {
    name: clean(b.company_name),
    domain,
    fit_grade: clean(b.fit_grade).toUpperCase(),
    fit_score: clean(b.fit_score),
    location_policy: clean(b.location_policy),
    top_problem: clean(b.top_problem),
    job_url: clean(b.job_url),
    open_role: clean(b.role_title),
    signal_date: clean(b.date_found),
    apply_method: clean(b.apply_method).toLowerCase(),
    apply_target: clean(b.apply_target),
    posted_date: clean(b.posted_date),
    post_age_days: /^-?\d+(\.\d+)?$/.test(age) ? String(Math.round(Number(age))) : ''
  };
  const contact = email ? {
    email,
    firstname: clean(b.first_name),
    lastname: clean(b.last_name),
    jobtitle: clean(b.title),
    linkedin_profile: clean(b.linkedin_url),
    // The opening line only travels to HubSpot if Clay's QC formula passed it.
    first_line: clean(b.line_qa).toLowerCase() === 'ok' ? clean(b.first_line) : ''
  } : null;
  return { domain, grade: company.fit_grade, company, contact, hasEmail: !!email };
}

// Decides what to write for a company. `found` is the HubSpot search hit
// ({ id, properties }) or undefined when the domain is not in the CRM yet.
function planCompanyWrite(desired, found) {
  const props = {};
  if (found) {
    const cur = found.properties || {};
    for (const [k, v] of Object.entries(desired)) {
      if (!v) continue;
      const existing = cur[k] === null || cur[k] === undefined ? '' : String(cur[k]);
      if (existing === String(v)) continue;
      if (!existing || REFRESH_FIELDS.includes(k)) props[k] = v;
    }
    return { action: Object.keys(props).length ? 'update' : 'unchanged', companyId: found.id, properties: props };
  }
  for (const [k, v] of Object.entries(desired)) if (v) props[k] = v;
  return { action: 'create', companyId: null, properties: props };
}

// A task is only created the first time an A or B company lands in the CRM.
function shouldCreateTask(companyAction, grade) {
  return companyAction === 'create' && ['A', 'B'].includes(grade);
}

module.exports = { normalizeRow, planCompanyWrite, shouldCreateTask, REFRESH_FIELDS };
