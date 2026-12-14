/**
 * Availity clearinghouse: real-time eligibility (Coverages API, X12 270/271 as JSON), prior
 * authorisation (Service Reviews API, X12 278 as JSON) and claim status (Claim Statuses API,
 * X12 276/277 as JSON), per practice.
 *
 * Credentials: an OAuth2 client-credentials app registered at developer.availity.com (client ID
 * + client secret, stored in vendor_integration_settings.client_id / client_secret — the secret
 * is sealed at rest by utils/secretBox). The practice also needs an Availity Essentials account
 * and, for production, the payer/enrolment approvals Availity asks for.
 *
 * Environment: `sandbox_mode` (the existing column) picks Availity's demo ("development partner")
 * API or production. Both use the same token endpoint.
 *
 * The paths below follow Availity's published API reference at the time of writing. They have
 * not been run against a live Availity account from here, so they are kept as named constants
 * and the connection test only exercises the token endpoint. `base_url` (validated as a public
 * https address when saved) replaces the host, for a proxy or a future host change.
 *
 * Claim SUBMISSION is not done through this client: AureonCare's claim submission API path is
 * the Optum JSON claim. With Availity the 837 file is generated (routes/edi.js) and uploaded
 * through Availity — see CAPABILITIES.
 */

const axios = require('axios');

// ── Availity endpoints (unverified against a live account: keep in one place) ────────────────
/** Production host of Availity's API gateway. */
const AVAILITY_HOST = 'https://api.availity.com';
/** OAuth2 client-credentials token endpoint (form post: grant_type, client_id, client_secret, scope). */
const AVAILITY_TOKEN_PATH = '/availity/v1/token';
/** Scope Availity issues for the HIPAA transaction APIs. */
const AVAILITY_TOKEN_SCOPE = 'hipaa';
/** API prefix per environment. The demo plan answers canned responses under "development-partner". */
const AVAILITY_API_PREFIX = {
  production: '/availity/v1',
  sandbox: '/availity/development-partner/v1',
};
/** Coverages (eligibility 270/271): POST form-encoded to start, GET /coverages/{id} to poll. */
const AVAILITY_COVERAGES_PATH = '/coverages';
/** Service reviews (prior authorisation, X12 278 as JSON): POST JSON to start, GET /service-reviews/{id} to poll. */
const AVAILITY_SERVICE_REVIEWS_PATH = '/service-reviews';
/** Claim statuses (276/277): GET /claim-statuses/{id}. */
const AVAILITY_CLAIM_STATUSES_PATH = '/claim-statuses';
/** Coverage statusCode meaning "still in progress" — poll again. */
const AVAILITY_IN_PROGRESS = new Set(['0', 'R1']);
const POLL_ATTEMPTS = 4;
const POLL_DELAY_MS = 1500;

const ACTIVE = new Set(['1', '2', '3', '4', '5']);
const INACTIVE = new Set(['6', '7', '8']);
const isoDay = (v) => (v && /^\d{4}-\d{2}-\d{2}/.test(String(v)) ? String(v).slice(0, 10) : null);
const ymdToIso = (v) => (v && /^\d{8}$/.test(v) ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}` : isoDay(v));

// ── benefit amounts ────────────────────────────────────────────────────────────────
const money = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(String(v).replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
};
/** Coinsurance as a whole percent: "20", "20%" and 0.2 all give 20. */
const percent = (v) => {
  const n = money(v);
  if (n === null) return null;
  return n > 0 && n <= 1 ? Math.round(n * 100) : Math.round(n);
};
/** The benefit for this service type, else health plan coverage (30), else the first with amounts. */
function pickBenefit(plan, serviceType) {
  const list = Array.isArray(plan && plan.benefits) ? plan.benefits : [];
  const code = (b) => String(b.type || b.serviceTypeCode || b.code || '');
  return list.find((b) => serviceType && code(b) === String(serviceType) && b.amounts)
    || list.find((b) => code(b) === '30' && b.amounts)
    || list.find((b) => b.amounts) || null;
}
/** One amount group ({ inNetwork: [...], outOfNetwork: [...] } or a bare array) → the in-network, Individual entry. */
function amountEntry(group) {
  if (!group) return null;
  const rows = Array.isArray(group) ? group
    : (Array.isArray(group.inNetwork) && group.inNetwork.length ? group.inNetwork
      : Array.isArray(group.notApplicableNetwork) && group.notApplicableNetwork.length ? group.notApplicableNetwork
        : Array.isArray(group.outOfNetwork) ? group.outOfNetwork : []);
  if (!rows.length) return null;
  const individual = rows.find((x) => /individual/i.test(String(x.level || x.coverageLevel || '')));
  return individual || rows[0];
}

class AvailityService {
  constructor(config = {}) {
    this.config = config;
    this.environment = config.sandbox_mode === false ? 'production' : 'sandbox';
    this.host = AVAILITY_HOST;
    if (config.base_url) {
      try { this.host = new URL(config.base_url).origin; } catch { /* rejected on save */ }
    }
    this.clientId = config.client_id || '';
    this.clientSecret = config.client_secret || '';
    // EDI mailbox (SFTP) sign-in, for fetching ERAs (services/era): separate from the API's client ID/secret.
    this.username = config.username || '';
    this.password = config.password || '';
    this.isEnabled = Boolean(config.is_enabled);
    this.settings = config.settings || {};
    this.accessToken = null;
    this.tokenExpiry = 0;
    this.pollDelayMs = POLL_DELAY_MS;
  }

  get tokenUrl() { return `${this.host}${AVAILITY_TOKEN_PATH}`; }

  get apiBase() { return `${this.host}${AVAILITY_API_PREFIX[this.environment]}`; }

  /** Configured = credentials stored AND switched on (same contract as the other vendor clients). */
  isConfigured() {
    return Boolean(this.clientId && this.clientSecret && this.isEnabled);
  }

  /** Bearer token, cached until shortly before it expires (Availity tokens last minutes). */
  async getToken() {
    if (this.accessToken && Date.now() < this.tokenExpiry) return this.accessToken;
    if (!this.clientId || !this.clientSecret) throw new Error('Availity client ID and secret are not configured');
    const form = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: this.clientId,
      client_secret: this.clientSecret,
      scope: AVAILITY_TOKEN_SCOPE,
    }).toString();
    let response;
    try {
      response = await axios.post(this.tokenUrl, form, {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        timeout: 15000,
      });
    } catch (error) {
      const status = error.response && error.response.status;
      throw new Error(status === 401 || status === 400
        ? 'Availity refused the client ID or secret'
        : `Could not reach Availity's token endpoint${status ? ` (HTTP ${status})` : ''}`);
    }
    const data = (response && response.data) || {};
    if (!data.access_token) throw new Error('Availity did not return an access token');
    const ttl = Number(data.expires_in) > 0 ? Number(data.expires_in) : 300;
    this.accessToken = data.access_token;
    this.tokenExpiry = Date.now() + Math.max(30, ttl - 60) * 1000;
    return this.accessToken;
  }

  /** Token endpoint only: proves the credentials without sending a transaction. */
  async testConnection() {
    try {
      this.accessToken = null;
      await this.getToken();
      return { success: true, message: `Connected to Availity (${this.environment}): credentials accepted.` };
    } catch (error) {
      return { success: false, message: error.message };
    }
  }

  async _request(method, path, { data, params, form } = {}) {
    const token = await this.getToken();
    return axios.request({
      method,
      url: `${this.apiBase}${path}`,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      },
      data: form ? new URLSearchParams(form).toString() : data,
      params,
      timeout: 30000,
    });
  }

  /**
   * Eligibility. `body` is the request services/eligibility/medicalNetwork.js builds (the 270 as
   * JSON); it is translated to the Coverages API's form fields. Returns { success, data } with
   * Availity's coverage JSON, which parseEligibility() reads.
   */
  async checkEligibility(body) {
    if (!this.isEnabled) return { success: false, error: 'Availity integration is not enabled' };
    const b = body || {};
    const sub = b.subscriber || {};
    const enc = b.encounter || {};
    const form = {
      payerId: b.tradingPartnerServiceId || '',
      providerNpi: (b.provider && b.provider.npi) || '',
      providerLastName: (b.provider && b.provider.organizationName) || '',
      memberId: sub.memberId || '',
      patientLastName: sub.lastName || '',
      patientFirstName: sub.firstName || '',
      patientBirthDate: ymdToIso(sub.dateOfBirth) || '',
      serviceType: (enc.serviceTypeCodes && enc.serviceTypeCodes[0]) || '30',
      asOfDate: ymdToIso(enc.dateOfService) || '',
    };
    if (sub.gender) form.patientGender = sub.gender;
    this._lastServiceType = form.serviceType;
    try {
      let { data } = await this._request('POST', AVAILITY_COVERAGES_PATH, { form });
      for (let i = 0; data && data.id && AVAILITY_IN_PROGRESS.has(String(data.statusCode)) && i < POLL_ATTEMPTS; i += 1) {
        await new Promise((r) => setTimeout(r, this.pollDelayMs));
        ({ data } = await this._request('GET', `${AVAILITY_COVERAGES_PATH}/${encodeURIComponent(data.id)}`));
      }
      return { success: true, data };
    } catch (error) {
      const data = error.response && error.response.data;
      // A 4xx with validation messages is the payer/gateway saying what is wrong: pass it on.
      if (data && typeof data === 'object' && (Array.isArray(data.validationMessages) || Array.isArray(data.errors))) {
        return { success: true, data, httpStatus: error.response.status };
      }
      return { success: false, error: error.message, response: data || null };
    }
  }

  /** Availity coverage JSON → the summary eligibility_checks stores ({ status, coverage, message }). */
  parseEligibility(json) {
    const r = json || {};
    const plans = Array.isArray(r.plans) ? r.plans : [];
    const plan = plans[0] || {};
    const msgs = [
      ...(Array.isArray(r.validationMessages) ? r.validationMessages : []),
      ...(Array.isArray(r.errors) ? r.errors : []),
      ...(Array.isArray(plan.errors) ? plan.errors : []),
    ].map((m) => m && (m.errorMessage || m.description || m.message)).filter(Boolean);

    let status = 'unknown';
    if (plans.some((p) => ACTIVE.has(String(p.statusCode)))) status = 'active';
    else if (plans.some((p) => INACTIVE.has(String(p.statusCode)))) status = 'inactive';
    else if (msgs.length) status = 'error';
    else if (r.statusCode && !AVAILITY_IN_PROGRESS.has(String(r.statusCode)) && String(r.statusCode) !== '4') status = 'error';

    // Benefit amounts: Availity nests them per benefit (service type) and network —
    // plans[].benefits[].amounts.{coPayment, coInsurance, deductibles, outOfPocket}.{inNetwork, outOfNetwork}[]
    // — each entry with amount / remaining and a level (Individual, Family). We take the benefit for
    // the service type asked about (else 30, health plan coverage), in-network, Individual first.
    const benefit = pickBenefit(plan, this._lastServiceType);
    const am = (benefit && benefit.amounts) || {};
    const copay = amountEntry(am.coPayment || am.copayment || am.coPay);
    const coins = amountEntry(am.coInsurance || am.coinsurance);
    const ded = amountEntry(am.deductibles || am.deductible);
    const oop = amountEntry(am.outOfPocket || am.outOfPockets || am.outOfPocketMaximum);
    const coverage = {
      payerName: (r.payer && r.payer.name) || null,
      planName: plan.groupName || plan.planName || plan.insuranceType || null,
      groupNumber: plan.groupNumber || null,
      coverageStart: isoDay(plan.coverageStartDate || plan.eligibilityStartDate || plan.planStartDate),
      coverageEnd: isoDay(plan.coverageEndDate || plan.eligibilityEndDate || plan.planEndDate),
      copay: copay ? money(copay.amount) : null,
      coinsurancePercent: coins ? percent(coins.amount !== undefined ? coins.amount : coins.percent) : null,
      deductible: ded ? { total: money(ded.amount !== undefined ? ded.amount : ded.totalAmount), remaining: money(ded.remaining !== undefined ? ded.remaining : ded.remainingAmount) } : null,
      outOfPocket: oop ? { total: money(oop.amount !== undefined ? oop.amount : oop.totalAmount), remaining: money(oop.remaining !== undefined ? oop.remaining : oop.remainingAmount) } : null,
    };
    const dental = require('../eligibility/dentalBenefits').fromAvaility(plan);
    if (dental) coverage.dental = dental;
    const errorText = msgs.join('; ');
    const message = status === 'active' ? 'Coverage is active.'
      : status === 'inactive' ? 'Coverage is not active for this date of service.'
        : errorText || (r.status ? `Availity: ${r.status}` : 'The payer did not say whether coverage is active.');
    return { status, coverage, message, controlNumber: r.controlNumber || r.id || null };
  }

  /**
   * Prior authorisation (278 service review). `pa` is the preapproval as routes/preapprovals.js
   * builds it (patient, provider, payer, dates, diagnosis and procedure codes). Polls while
   * Availity is still working on it. Returns { success, requestId, status, authorizationNumber,
   * decision, response } or { success: false, error, response }.
   */
  async submitServiceReview(pa) {
    if (!this.isEnabled) return { success: false, error: 'Availity integration is not enabled' };
    const p = pa || {}; const pt = p.patient || {}; const pr = p.provider || {}; const payer = p.payer || {};
    const day = (v) => (v ? isoDay(v instanceof Date ? v.toISOString() : String(v)) : null);
    const body = {
      requestTypeCode: 'HS',                                  // health services review
      serviceTypeCode: p.service_type_code || '3',             // consultation
      placeOfServiceCode: p.place_of_service || '11',          // office
      fromDate: day(p.service_start_date), toDate: day(p.service_end_date || p.service_start_date),
      payer: { id: payer.electronic_payer_id || payer.payer_id || payer.payerId || '', name: payer.name || undefined },
      requestingProvider: { npi: pr.npi || p.practice_npi || '', lastName: pr.last_name || pr.lastName || '', firstName: pr.first_name || pr.firstName || '' },
      subscriber: { memberId: pt.insurance_id || (pt.insurance_info && (pt.insurance_info.member_id || pt.insurance_info.memberId)) || p.member_id || '', lastName: pt.last_name || '', firstName: pt.first_name || '' },
      patient: { lastName: pt.last_name || '', firstName: pt.first_name || '', birthDate: day(pt.date_of_birth), subscriberRelationshipCode: '18' },
      diagnoses: (p.diagnosis_codes || []).filter((d) => d && d.code).map((d, i) => ({ qualifierCode: i === 0 ? 'ABK' : 'ABF', code: String(d.code).replace('.', '') })),
      procedures: (p.procedure_codes || []).filter((x) => x && x.code).map((x) => ({
        qualifierCode: 'HC', code: x.code, quantity: String(x.quantity || 1), quantityTypeCode: 'UN',
        fromDate: day(p.service_start_date), toDate: day(p.service_end_date || p.service_start_date),
      })),
      notes: p.clinical_notes ? String(p.clinical_notes).slice(0, 264) : undefined,
    };
    try {
      let { data } = await this._request('POST', AVAILITY_SERVICE_REVIEWS_PATH, { data: body });
      for (let i = 0; data && data.id && AVAILITY_IN_PROGRESS.has(String(data.statusCode)) && i < POLL_ATTEMPTS; i += 1) {
        await new Promise((r) => setTimeout(r, this.pollDelayMs));
        ({ data } = await this._request('GET', `${AVAILITY_SERVICE_REVIEWS_PATH}/${encodeURIComponent(data.id)}`));
      }
      return { success: true, ...this.parseServiceReview(data), response: data };
    } catch (error) {
      const data = error.response && error.response.data;
      const msgs = data && [...(data.validationMessages || []), ...(data.errors || [])]
        .map((m) => m && (m.errorMessage || m.message || m.description)).filter(Boolean);
      return { success: false, error: (msgs && msgs.length ? msgs.join('; ') : error.message), response: data || null };
    }
  }

  /** Availity's service review → { requestId, status, decision, authorizationNumber }. */
  parseServiceReview(json) {
    const r = json || {};
    const certCode = String(r.certificationActionCode || r.actionCode || (r.certification && r.certification.actionCode) || '');
    const decision = { A1: 'approved', A2: 'approved', A3: 'denied', A4: 'pended', A6: 'modified', C: 'cancelled', CT: 'contact payer', NA: 'no action required' }[certCode]
      || (/approved|certified/i.test(r.status || '') ? 'approved' : /denied|not certified/i.test(r.status || '') ? 'denied' : 'pended');
    return {
      requestId: r.id || r.referenceNumber || null,
      status: r.status || null,
      decision,
      authorizationNumber: r.certificationNumber || r.authorizationNumber || (r.certification && r.certification.number) || null,
    };
  }

  /**
   * Claim status search (276/277): the same body the Optum call takes (services/claimStatus),
   * sent as Availity's query parameters; polls while Availity is still asking the payer.
   */
  async checkClaimStatus(body) {
    if (!this.isEnabled) return { success: false, error: 'Availity integration is not enabled' };
    const b = body || {};
    const sub = b.subscriber || {};
    const enc = b.encounter || {};
    const prov = (b.providers && b.providers[0]) || {};
    const dep = b.dependent || null;
    const params = {
      'payer.id': b.tradingPartnerServiceId || '',
      'providers.npi': prov.npi || '',
      'providers.lastName': prov.organizationName || '',
      ...(prov.taxId ? { 'providers.taxId': prov.taxId } : {}),
      'subscriber.memberId': sub.memberId || '',
      'subscriber.lastName': sub.lastName || '',
      'subscriber.firstName': sub.firstName || '',
      'patient.lastName': (dep || sub).lastName || '',
      'patient.firstName': (dep || sub).firstName || '',
      'patient.birthDate': ymdToIso((dep || sub).dateOfBirth) || '',
      fromDate: ymdToIso(enc.beginningDateOfService) || '',
      toDate: ymdToIso(enc.endDateOfService || enc.beginningDateOfService) || '',
      ...(enc.submittedAmount ? { claimAmount: enc.submittedAmount } : {}),
      ...(enc.patientAccountNumber ? { patientControlNumber: enc.patientAccountNumber } : {}),
    };
    try {
      let { data } = await this._request('GET', AVAILITY_CLAIM_STATUSES_PATH, { params });
      for (let i = 0; data && data.id && AVAILITY_IN_PROGRESS.has(String(data.statusCode)) && i < POLL_ATTEMPTS; i += 1) {
        await new Promise((r) => setTimeout(r, this.pollDelayMs));
        ({ data } = await this._request('GET', `${AVAILITY_CLAIM_STATUSES_PATH}/${encodeURIComponent(data.id)}`));
      }
      return { success: true, data };
    } catch (error) {
      const data = error.response && error.response.data;
      if (data && typeof data === 'object' && (Array.isArray(data.validationMessages) || Array.isArray(data.errors))) {
        return { success: true, data, httpStatus: error.response.status };
      }
      return { success: false, error: error.message, response: data || null };
    }
  }

  parseClaimStatus(json) { return require('../claimStatus').parseAvaility(json); }

  /** Claim status (276/277) by Availity's claim-status id. Same result shape as OptumService. */
  async getClaimStatus(claimStatusId) {
    if (!this.isEnabled) return { success: false, error: 'Availity integration is not enabled' };
    try {
      const { data } = await this._request('GET', `${AVAILITY_CLAIM_STATUSES_PATH}/${encodeURIComponent(claimStatusId)}`);
      const claim = (data && Array.isArray(data.claimStatuses) && data.claimStatuses[0]) || data || {};
      return {
        success: true,
        status: claim.status || (data && data.status) || null,
        payerStatus: claim.statusDetails || claim.payerStatus || null,
        data,
      };
    } catch (error) {
      return { success: false, error: error.message, response: (error.response && error.response.data) || null };
    }
  }
}

AvailityService.CAPABILITIES = { eligibility: true, claimStatus: true, claimSubmission: 'file', priorAuth: true };
AvailityService.DISPLAY_NAME = 'Availity';
AvailityService.ENDPOINTS = {
  AVAILITY_HOST, AVAILITY_TOKEN_PATH, AVAILITY_TOKEN_SCOPE, AVAILITY_API_PREFIX,
  AVAILITY_COVERAGES_PATH, AVAILITY_CLAIM_STATUSES_PATH, AVAILITY_SERVICE_REVIEWS_PATH,
};

module.exports = AvailityService;
