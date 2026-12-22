/**
 * OpenAPI 3.1 description of the AureonCare Integration API v1 (routes/v1).
 * Served at /api/v1/openapi.json and copied to frontend/public/docs/api/openapi.json by
 * `npm run docs:api` (scripts/build-api-docs.js). test/api-v1/openapi.test.js checks that every
 * route in the router is described here and nothing described is missing from the router.
 */
const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const P = (name) => ({ $ref: `#/components/parameters/${name}` });
const R = (name) => ({ $ref: `#/components/responses/${name}` });
const json = (schema, example) => ({ 'application/json': { schema, ...(example ? { example } : {}) } });
const ok = (description, schema, example) => ({ description, content: json(schema, example) });
const list = (item) => ({
  type: 'object', required: ['data', 'next_cursor'],
  properties: { data: { type: 'array', items: ref(item) }, next_cursor: { type: ['string', 'null'], description: 'Pass as `cursor` for the next page; null on the last page.' } },
});
const errors = (...codes) => Object.fromEntries(codes.map((c) => [String(c), R({ 400: 'BadRequest', 401: 'Unauthorized', 402: 'PlanRequired', 403: 'Forbidden', 404: 'NotFound', 409: 'Conflict', 422: 'Validation', 429: 'RateLimited' }[c])]));
const STD = [401, 402, 403, 429];
const op = (o) => ({ ...o, responses: { ...o.responses, ...errors(...STD, ...(o.extraErrors || [])) }, extraErrors: undefined });
const secured = (scope) => ({ security: [{ apiKey: [scope] }], 'x-required-scope': scope });
const uuid = { type: 'string', format: 'uuid' };
const dt = { type: 'string', format: 'date-time' };
const nul = (t) => ({ ...t, type: [t.type, 'null'] });
const idParam = (what) => ({ name: 'id', in: 'path', required: true, schema: uuid, description: `The ${what}'s id.` });

const fhirJson = (description) => ({ description, content: { 'application/fhir+json': { schema: { type: 'object', description: 'A FHIR R4 resource or searchset Bundle. See https://hl7.org/fhir/R4/.' } } } });
const fhirOp = (scope, summary, params = []) => ({
  tags: ['FHIR R4'], summary, ...secured(scope), parameters: params,
  responses: { 200: fhirJson('A FHIR resource or searchset Bundle.'), 401: fhirJson('No or invalid key (OperationOutcome).'), 403: fhirJson('Missing scope or permission (OperationOutcome).'), 404: fhirJson('Not found (OperationOutcome).') },
});
const q = (name, description, schema = { type: 'string' }) => ({ name, in: 'query', schema, description });

module.exports = {
  openapi: '3.1.0',
  info: {
    title: 'AureonCare Integration API',
    version: '1.0.0',
    summary: 'Connect other apps to an AureonCare practice: patients, scheduling, billing and webhooks, plus FHIR R4.',
    description: [
      'The Integration API lets a practice connect its other systems (websites, booking widgets, CRMs, accounting and analytics tools, other clinical systems) to AureonCare.',
      '',
      'It is a REST API over HTTPS, described by this OpenAPI 3.1 document. Requests and responses are JSON (`application/json`); errors are RFC 9457 problem details (`application/problem+json`); FHIR resources are `application/fhir+json` (HL7 FHIR R4 4.0.1). Webhooks follow the Standard Webhooks specification.',
      '',
      'Access is per practice, with API keys an admin creates in **Settings → Integrations → API & webhooks**. A key has scopes, acts as one of the practice\'s roles, can be limited to IP addresses, and expires after a time limit. The API is included in the Enterprise and On-premise plans.',
      '',
      'Clinical notes, prescriptions, psychotherapy notes and patients protected under 42 CFR Part 2 are not available through the API.',
    ].join('\n'),
    contact: { name: 'AureonCare support', url: 'https://app.aureoncare.tech/docs/', email: 'support@aureoncare.tech' },
    termsOfService: 'https://app.aureoncare.tech/terms.html',
    license: { name: 'Proprietary — use under the AureonCare Terms of Service', url: 'https://app.aureoncare.tech/terms.html' },
  },
  servers: [{ url: 'https://app.aureoncare.tech/api/v1', description: 'Production' }],
  security: [{ apiKey: [] }],
  tags: [
    { name: 'Practice', description: 'The practice, its providers, locations and appointment types. Scope `practice:read`.' },
    { name: 'Patients', description: 'Patient demographics and contact details. Scopes `patients:read`, `patients:write`.' },
    { name: 'Appointments', description: 'Appointments and free times. Scopes `appointments:read`, `appointments:write`.' },
    { name: 'Billing', description: 'Invoices and payments (read only). Scope `billing:read`.' },
    { name: 'Webhooks', description: 'Endpoints that receive events. Scope `webhooks:manage` (key must act as admin).' },
    { name: 'FHIR R4', description: 'Read-only HL7 FHIR R4 access to Patient, Practitioner, Appointment and Location.' },
  ],
  paths: {
    '/practice': { get: op({ tags: ['Practice'], operationId: 'getPractice', summary: 'Get the practice', ...secured('practice:read'), responses: { 200: ok('The practice the key belongs to.', ref('Practice')) } }) },
    '/providers': { get: op({ tags: ['Practice'], operationId: 'listProviders', summary: 'List providers', ...secured('practice:read'), parameters: [P('limit'), P('cursor')], responses: { 200: ok('Active providers.', list('Provider')) }, extraErrors: [400] }) },
    '/providers/{id}': { get: op({ tags: ['Practice'], operationId: 'getProvider', summary: 'Get a provider', ...secured('practice:read'), parameters: [idParam('provider')], responses: { 200: ok('The provider.', ref('Provider')) }, extraErrors: [404] }) },
    '/locations': { get: op({ tags: ['Practice'], operationId: 'listLocations', summary: 'List locations', ...secured('practice:read'), parameters: [P('limit'), P('cursor')], responses: { 200: ok('Active locations.', list('Location')) }, extraErrors: [400] }) },
    '/appointment-types': { get: op({ tags: ['Practice'], operationId: 'listAppointmentTypes', summary: 'List appointment types', description: 'The services patients can be booked for, with their length.', ...secured('practice:read'), parameters: [P('limit'), P('cursor')], responses: { 200: ok('Active appointment types.', list('AppointmentType')) }, extraErrors: [400] }) },

    '/patients': {
      get: op({
        tags: ['Patients'], operationId: 'listPatients', summary: 'List or find patients', ...secured('patients:read'),
        description: 'Newest changes first. Combine filters to find a patient before creating one, or use `updated_since` to sync changes.',
        parameters: [q('email', 'Exact email (case-insensitive).', { type: 'string', format: 'email' }), q('phone', 'Phone number; matched on its last 9 digits.'),
          q('last_name', 'Exact last name (case-insensitive).'), q('date_of_birth', 'YYYY-MM-DD.', { type: 'string', format: 'date' }), q('mrn', 'Medical record number.'),
          P('updatedSince'), P('limit'), P('cursor')],
        responses: { 200: ok('Matching patients.', list('Patient')) }, extraErrors: [400, 422],
      }),
      post: op({
        tags: ['Patients'], operationId: 'createPatient', summary: 'Create a patient', ...secured('patients:write'),
        description: 'Creates a patient without a portal account; the practice can invite them to the portal later. Counts towards the plan\'s patient limit.',
        requestBody: { required: true, content: json(ref('PatientCreate'), { first_name: 'Maria', last_name: 'Schmidt', date_of_birth: '1987-04-12', gender: 'female', email: 'maria@example.com', phone: '+4915123456789', address: { line: 'Hauptstr. 5', city: 'Berlin', postal_code: '10115', country: 'DE' } }) },
        responses: { 201: { ...ok('The new patient.', ref('Patient')), headers: { Location: { schema: { type: 'string' }, description: 'URL of the new patient.' } } } }, extraErrors: [400, 422],
      }),
    },
    '/patients/{id}': {
      get: op({ tags: ['Patients'], operationId: 'getPatient', summary: 'Get a patient', ...secured('patients:read'), parameters: [idParam('patient')], responses: { 200: ok('The patient.', ref('Patient')) }, extraErrors: [404] }),
      patch: op({
        tags: ['Patients'], operationId: 'updatePatient', summary: 'Update a patient', ...secured('patients:write'), parameters: [idParam('patient')],
        description: 'JSON Merge Patch (RFC 7396): send only the fields to change; `null` clears a field.',
        requestBody: { required: true, content: { 'application/merge-patch+json': { schema: ref('PatientUpdate') }, 'application/json': { schema: ref('PatientUpdate') } } },
        responses: { 200: ok('The updated patient.', ref('Patient')) }, extraErrors: [400, 404, 422],
      }),
    },

    '/availability': {
      get: op({
        tags: ['Appointments'], operationId: 'getAvailability', summary: 'Free appointment times', ...secured('appointments:read'),
        description: "Free start times for a provider, using their working hours, time off, other appointments and the practice's slot interval. Times are practice local time.",
        parameters: [{ ...q('provider_id', 'Provider.', uuid), required: true }, { ...q('date', 'First day, YYYY-MM-DD.', { type: 'string', format: 'date' }), required: true },
          q('days', 'Number of days from `date` (1–14).', { type: 'integer', minimum: 1, maximum: 14, default: 1 }),
          q('appointment_type_id', 'Use this appointment type\'s length.'), q('duration_minutes', 'Length when no type is given.', { type: 'integer', minimum: 5, maximum: 480, default: 30 })],
        responses: { 200: ok('Free times.', ref('Availability')) }, extraErrors: [404, 422],
      }),
    },
    '/appointments': {
      get: op({
        tags: ['Appointments'], operationId: 'listAppointments', summary: 'List appointments', ...secured('appointments:read'),
        parameters: [q('patient_id', 'Patient.', uuid), q('provider_id', 'Provider.', uuid), q('location_id', 'Location.', uuid),
          q('status', 'One or more of scheduled, confirmed, checked_in, in_progress, completed, cancelled, no_show (comma-separated).'),
          q('start_from', 'Start on or after (practice local time), YYYY-MM-DD or YYYY-MM-DDTHH:MM:SS.'), q('start_to', 'Start before (a date means up to the end of that day).'),
          P('updatedSince'), P('limit'), P('cursor')],
        responses: { 200: ok('Appointments, earliest first.', list('Appointment')) }, extraErrors: [400, 422],
      }),
      post: op({
        tags: ['Appointments'], operationId: 'createAppointment', summary: 'Book an appointment', ...secured('appointments:write'),
        description: 'Checks the same rules as the app (working hours, time off, clashes for the provider and the patient). The patient and provider get the practice\'s usual confirmation. `booking_source` is `api`.',
        requestBody: { required: true, content: json(ref('AppointmentCreate'), { patient_id: '9b2f6c1e-2a4b-4c3d-8e9f-0a1b2c3d4e5f', provider_id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f', appointment_type_id: '3', start: '2026-03-02T09:30:00', reason: 'Follow-up' }) },
        responses: { 201: { ...ok('The appointment.', ref('Appointment')), headers: { Location: { schema: { type: 'string' } } } } }, extraErrors: [400, 404, 409, 422],
      }),
    },
    '/appointments/{id}': {
      get: op({ tags: ['Appointments'], operationId: 'getAppointment', summary: 'Get an appointment', ...secured('appointments:read'), parameters: [idParam('appointment')], responses: { 200: ok('The appointment.', ref('Appointment')) }, extraErrors: [404] }),
      patch: op({
        tags: ['Appointments'], operationId: 'updateAppointment', summary: 'Reschedule or update an appointment', ...secured('appointments:write'), parameters: [idParam('appointment')],
        description: 'Change `start` and/or `provider_id` to reschedule (checked for clashes), or set `status`, `reason` or `location_id`. Status changes apply the practice\'s no-show fees, membership visits and recalls, as in the app. To cancel, use the cancel endpoint.',
        requestBody: { required: true, content: { 'application/json': { schema: ref('AppointmentUpdate') }, 'application/merge-patch+json': { schema: ref('AppointmentUpdate') } } },
        responses: { 200: ok('The updated appointment.', ref('Appointment')) }, extraErrors: [400, 404, 409, 422],
      }),
    },
    '/appointments/{id}/cancel': {
      post: op({
        tags: ['Appointments'], operationId: 'cancelAppointment', summary: 'Cancel an appointment', ...secured('appointments:write'), parameters: [idParam('appointment')],
        description: "Cancels with the practice's rules: late-cancellation fee or deposit refund, reminders stopped, group places freed, patient told.",
        requestBody: { required: false, content: json({ type: 'object', properties: { reason: { type: 'string', maxLength: 1000 } } }) },
        responses: { 200: ok('The cancelled appointment.', ref('Appointment')) }, extraErrors: [404, 409],
      }),
    },

    '/invoices': { get: op({ tags: ['Billing'], operationId: 'listInvoices', summary: 'List invoices', ...secured('billing:read'), parameters: [q('patient_id', 'Patient.', uuid), q('status', 'e.g. draft, sent, partially_paid, paid, overdue, cancelled.'), P('updatedSince'), P('limit'), P('cursor')], responses: { 200: ok('Invoices, newest first.', list('Invoice')) }, extraErrors: [400, 422] }) },
    '/invoices/{id}': { get: op({ tags: ['Billing'], operationId: 'getInvoice', summary: 'Get an invoice with its lines', ...secured('billing:read'), parameters: [idParam('invoice')], responses: { 200: ok('The invoice, with `items`.', ref('Invoice')) }, extraErrors: [404] }) },
    '/payments': { get: op({ tags: ['Billing'], operationId: 'listPayments', summary: 'List payments', ...secured('billing:read'), parameters: [q('patient_id', 'Patient.', uuid), q('invoice_id', 'Invoice.', uuid), q('paid_from', 'Paid at or after.', dt), q('paid_to', 'Paid before.', dt), P('limit'), P('cursor')], responses: { 200: ok('Payments, newest first.', list('Payment')) }, extraErrors: [400, 422] }) },
    '/payments/{id}': { get: op({ tags: ['Billing'], operationId: 'getPayment', summary: 'Get a payment', ...secured('billing:read'), parameters: [idParam('payment')], responses: { 200: ok('The payment.', ref('Payment')) }, extraErrors: [404] }) },

    '/webhooks/event-types': { get: op({ tags: ['Webhooks'], operationId: 'listWebhookEventTypes', summary: 'List event types', ...secured('webhooks:manage'), responses: { 200: ok('Event types you can subscribe to.', { type: 'object', properties: { data: { type: 'array', items: { type: 'object', properties: { type: { type: 'string' }, description: { type: 'string' } } } } } }) } }) },
    '/webhooks': {
      get: op({ tags: ['Webhooks'], operationId: 'listWebhooks', summary: 'List webhook endpoints', ...secured('webhooks:manage'), responses: { 200: ok('Endpoints.', list('WebhookEndpoint')) } }),
      post: op({
        tags: ['Webhooks'], operationId: 'createWebhook', summary: 'Add a webhook endpoint', ...secured('webhooks:manage'),
        description: 'The URL must be public HTTPS. The response includes the signing `secret` once: store it. An endpoint made with a key stops when that key expires or is revoked. At most 10 per practice.',
        requestBody: { required: true, content: json(ref('WebhookCreate'), { url: 'https://example.com/aureoncare/webhook', events: ['appointment.created', 'appointment.cancelled'], description: 'Website booking sync' }) },
        responses: { 201: ok('The endpoint, with `secret`.', { allOf: [ref('WebhookEndpoint'), { type: 'object', properties: { secret: { type: 'string', description: 'whsec_… — shown only now.' } } }] }) }, extraErrors: [409, 422],
      }),
    },
    '/webhooks/{id}': {
      get: op({ tags: ['Webhooks'], operationId: 'getWebhook', summary: 'Get a webhook endpoint', ...secured('webhooks:manage'), parameters: [idParam('webhook endpoint')], responses: { 200: ok('The endpoint.', ref('WebhookEndpoint')) }, extraErrors: [404] }),
      patch: op({ tags: ['Webhooks'], operationId: 'updateWebhook', summary: 'Change a webhook endpoint', ...secured('webhooks:manage'), parameters: [idParam('webhook endpoint')], requestBody: { required: true, content: json(ref('WebhookUpdate')) }, responses: { 200: ok('The endpoint.', ref('WebhookEndpoint')) }, extraErrors: [404, 422] }),
      delete: op({ tags: ['Webhooks'], operationId: 'deleteWebhook', summary: 'Delete a webhook endpoint', ...secured('webhooks:manage'), parameters: [idParam('webhook endpoint')], responses: { 204: { description: 'Deleted; pending deliveries are dropped.' } }, extraErrors: [404] }),
    },
    '/webhooks/{id}/test': { post: op({ tags: ['Webhooks'], operationId: 'testWebhook', summary: 'Send a test event', ...secured('webhooks:manage'), parameters: [idParam('webhook endpoint')], responses: { 200: ok('What the endpoint answered.', { type: 'object', properties: { delivered: { type: 'boolean' }, status_code: { type: ['integer', 'null'] }, error: { type: ['string', 'null'] } } }) }, extraErrors: [404] }) },
    '/webhooks/{id}/deliveries': { get: op({ tags: ['Webhooks'], operationId: 'listWebhookDeliveries', summary: 'Recent deliveries', ...secured('webhooks:manage'), parameters: [idParam('webhook endpoint'), q('limit', 'Up to 200.', { type: 'integer', default: 50 })], responses: { 200: ok('Deliveries, newest first.', list('WebhookDelivery')) }, extraErrors: [404] }) },

    '/fhir/metadata': { get: { tags: ['FHIR R4'], operationId: 'fhirCapabilities', summary: 'CapabilityStatement', security: [], responses: { 200: fhirJson('What this FHIR server supports. No key needed.'), 429: R('RateLimited') } } },
    '/fhir/Patient': { get: { operationId: 'fhirSearchPatient', ...fhirOp('patients:read', 'Search Patient', ['_id', 'family', 'given', 'name', 'birthdate', 'email', 'phone', 'identifier', '_count', '_offset'].map((n) => q(n, `FHIR search parameter \`${n}\`.`))) } },
    '/fhir/Patient/{id}': { get: { operationId: 'fhirReadPatient', ...fhirOp('patients:read', 'Read Patient', [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }]) } },
    '/fhir/Practitioner': { get: { operationId: 'fhirSearchPractitioner', ...fhirOp('practice:read', 'Search Practitioner', ['_id', 'family', 'name', '_count', '_offset'].map((n) => q(n, `FHIR search parameter \`${n}\`.`))) } },
    '/fhir/Practitioner/{id}': { get: { operationId: 'fhirReadPractitioner', ...fhirOp('practice:read', 'Read Practitioner', [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }]) } },
    '/fhir/Appointment': { get: { operationId: 'fhirSearchAppointment', ...fhirOp('appointments:read', 'Search Appointment', [q('_id', 'Id.'), q('patient', 'Patient/{id} or id.'), q('practitioner', 'Practitioner/{id} or id.'), q('date', 'With prefix: ge2026-03-01, le2026-03-31 (repeatable).'), q('status', 'booked, pending, checked-in, arrived, fulfilled, cancelled, noshow.'), q('_count', 'Page size (≤100).'), q('_offset', 'Offset.')]) } },
    '/fhir/Appointment/{id}': { get: { operationId: 'fhirReadAppointment', ...fhirOp('appointments:read', 'Read Appointment', [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }]) } },
    '/fhir/Location': { get: { operationId: 'fhirSearchLocation', ...fhirOp('practice:read', 'Search Location', [q('_id', 'Id.'), q('_count', 'Page size.'), q('_offset', 'Offset.')]) } },
    '/fhir/Location/{id}': { get: { operationId: 'fhirReadLocation', ...fhirOp('practice:read', 'Read Location', [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }]) } },
  },
  webhooks: {
    event: {
      post: {
        operationId: 'receiveEvent',
        summary: 'An event at the practice',
        description: 'Sent to each endpoint subscribed to the event type, signed per Standard Webhooks (`webhook-id`, `webhook-timestamp`, `webhook-signature`). Answer 2xx within 10 seconds. The payload holds ids only; fetch the record with your key.',
        parameters: [
          { name: 'webhook-id', in: 'header', required: true, schema: { type: 'string' }, description: 'Event id; the same on retries, so you can ignore duplicates.' },
          { name: 'webhook-timestamp', in: 'header', required: true, schema: { type: 'string' }, description: 'Unix seconds of this attempt. Reject if more than 5 minutes off.' },
          { name: 'webhook-signature', in: 'header', required: true, schema: { type: 'string' }, description: '`v1,` + base64 HMAC-SHA256 of `{id}.{timestamp}.{body}` with the secret (base64 part after `whsec_`).' },
        ],
        requestBody: { content: json(ref('WebhookEvent'), { id: 'evt_5f1c2a9b0d3e4f6a7b8c9d0e', type: 'appointment.created', timestamp: '2026-03-01T10:15:00.000Z', practice_id: '0c1d2e3f-4a5b-4c6d-8e9f-a0b1c2d3e4f5', data: { object: 'appointment', id: '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d', patient_id: '9b2f6c1e-2a4b-4c3d-8e9f-0a1b2c3d4e5f' } }) },
        responses: { '2XX': { description: 'Received. Anything else is retried after 1 min, 5 min, 30 min, 2 h, 8 h and 24 h.' } },
      },
    },
  },
  components: {
    securitySchemes: {
      apiKey: {
        type: 'http', scheme: 'bearer', bearerFormat: 'ack_<12>_<32> practice API key',
        description: 'A practice API key: `Authorization: Bearer ack_…` (RFC 6750). `X-API-Key: ack_…` is also accepted. Keys are created by admins in Settings → Integrations → API & webhooks and carry scopes; each call also needs the permission of the role the key acts as.',
      },
    },
    parameters: {
      limit: { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 }, description: 'Page size.' },
      cursor: { name: 'cursor', in: 'query', schema: { type: 'string' }, description: '`next_cursor` from the previous page.' },
      updatedSince: { name: 'updated_since', in: 'query', schema: dt, description: 'Only records changed at or after this time (RFC 3339).' },
    },
    responses: {
      BadRequest: { description: 'The request is malformed (bad JSON, bad cursor).', content: { 'application/problem+json': { schema: ref('Problem') } } },
      Unauthorized: { description: 'No key, or the key is invalid, expired or revoked.', headers: { 'WWW-Authenticate': { schema: { type: 'string' } } }, content: { 'application/problem+json': { schema: ref('Problem'), example: { type: 'https://app.aureoncare.tech/docs/api/#error-invalid_key', title: 'Unauthorized', status: 401, code: 'invalid_key', detail: 'The API key is not valid, has expired, or has been revoked.' } } } },
      PlanRequired: { description: "The practice's plan does not include API access (code `plan_required`), or the subscription is read-only and the call changes data (code `SubscriptionInactive`).", content: { 'application/problem+json': { schema: ref('Problem') }, 'application/json': { schema: { type: 'object' } } } },
      Forbidden: { description: 'Missing scope (`insufficient_scope`), the role the key acts as lacks the permission (`role_permission_denied`), IP not allowed (`ip_not_allowed`), issuing admin no longer active (`key_suspended`) or not available for the specialty (`not_available_for_specialty`).', content: { 'application/problem+json': { schema: ref('Problem') } } },
      NotFound: { description: 'No such record at this practice.', content: { 'application/problem+json': { schema: ref('Problem') } } },
      Conflict: { description: 'The time is taken (`slot_unavailable`), the appointment is cancelled, or a limit is reached.', content: { 'application/problem+json': { schema: ref('Problem') } } },
      Validation: { description: 'A field is missing or invalid (`validation_failed`); `errors` lists them.', content: { 'application/problem+json': { schema: ref('Problem'), example: { type: 'https://app.aureoncare.tech/docs/api/#error-validation_failed', title: 'Unprocessable Content', status: 422, code: 'validation_failed', detail: 'date_of_birth must be YYYY-MM-DD.', errors: [{ field: 'date_of_birth', detail: 'date_of_birth must be YYYY-MM-DD.' }] } } } },
      RateLimited: { description: 'Too many requests: 300 a minute per key, 1,000 per 15 minutes per IP. See `Retry-After` and the `RateLimit-*` headers.', headers: { 'Retry-After': { schema: { type: 'integer' } } }, content: { 'application/problem+json': { schema: ref('Problem') } } },
    },
    schemas: {
      Problem: {
        type: 'object', description: 'RFC 9457 problem details.', required: ['type', 'title', 'status', 'code', 'detail'],
        properties: { type: { type: 'string', format: 'uri' }, title: { type: 'string' }, status: { type: 'integer' }, code: { type: 'string', description: 'Stable machine-readable code.' }, detail: { type: 'string' },
          errors: { type: 'array', items: { type: 'object', properties: { field: { type: 'string' }, detail: { type: 'string' } } } } },
      },
      Address: { type: 'object', properties: { line: nul({ type: 'string' }), city: nul({ type: 'string' }), state: nul({ type: 'string' }), postal_code: nul({ type: 'string' }), country: nul({ type: 'string', description: 'ISO 3166-1 alpha-2.' }) } },
      Practice: { type: 'object', properties: { id: uuid, object: { const: 'practice' }, name: { type: 'string' }, country: nul({ type: 'string' }), timezone: nul({ type: 'string', description: 'IANA time zone; appointment times are in it.' }), currency: { type: 'string', description: 'ISO 4217.' }, phone: nul({ type: 'string' }), email: nul({ type: 'string' }), website: nul({ type: 'string' }), address: ref('Address') } },
      Provider: { type: 'object', properties: { id: uuid, object: { const: 'provider' }, first_name: { type: 'string' }, last_name: { type: 'string' }, specialty: nul({ type: 'string' }), specialty_code: nul({ type: 'string' }) } },
      Location: { type: 'object', properties: { id: uuid, object: { const: 'location' }, name: { type: 'string' }, type: nul({ type: 'string' }), is_primary: { type: 'boolean' }, address: ref('Address'), phone: nul({ type: 'string' }), email: nul({ type: 'string' }), timezone: nul({ type: 'string' }) } },
      AppointmentType: { type: 'object', properties: { id: { type: 'string' }, object: { const: 'appointment_type' }, name: { type: 'string' }, description: nul({ type: 'string' }), duration_minutes: { type: 'integer' }, max_participants: { type: 'integer' }, deposit_amount: { type: 'number' }, no_show_fee: { type: 'number' }, late_cancel_fee: { type: 'number' } } },
      Patient: {
        type: 'object', properties: {
          id: uuid, object: { const: 'patient' }, mrn: nul({ type: 'string' }), first_name: { type: 'string' }, last_name: { type: 'string' },
          date_of_birth: nul({ type: 'string', format: 'date' }), gender: nul({ type: 'string', enum: ['male', 'female', 'other', 'unknown', null] }),
          email: nul({ type: 'string', format: 'email' }), phone: nul({ type: 'string' }), address: ref('Address'), status: { type: 'string', enum: ['active', 'inactive'] }, created_at: dt, updated_at: dt,
        },
      },
      PatientCreate: {
        type: 'object', required: ['first_name', 'last_name', 'date_of_birth'],
        properties: { first_name: { type: 'string', maxLength: 100 }, last_name: { type: 'string', maxLength: 100 }, date_of_birth: { type: 'string', format: 'date' }, gender: { type: 'string', enum: ['male', 'female', 'other', 'unknown'] }, email: { type: 'string', format: 'email' }, phone: { type: 'string', description: 'E.164 recommended.' }, mrn: { type: 'string', description: 'Your own record number; omitted, the next in the practice\'s MRN-<n> series is used.' }, address: ref('Address') },
      },
      PatientUpdate: { type: 'object', description: 'Any PatientCreate field, plus `status`. `first_name`, `last_name`, `date_of_birth` and `mrn` cannot be cleared.', properties: { first_name: { type: 'string' }, last_name: { type: 'string' }, date_of_birth: { type: 'string', format: 'date' }, gender: nul({ type: 'string' }), email: nul({ type: 'string', format: 'email' }), phone: nul({ type: 'string' }), mrn: { type: 'string' }, address: nul({ ...ref('Address'), type: 'object' }), status: { type: 'string', enum: ['active', 'inactive'] } } },
      Appointment: {
        type: 'object', properties: {
          id: uuid, object: { const: 'appointment' }, patient_id: uuid, provider_id: uuid, location_id: nul(uuid), appointment_type_id: nul({ type: 'string' }), appointment_type: nul({ type: 'string' }),
          start: { type: 'string', description: 'Practice local time, YYYY-MM-DDTHH:MM:SS (no offset); see `timezone`.' }, end: { type: 'string' }, timezone: nul({ type: 'string' }), duration_minutes: nul({ type: 'integer' }),
          status: { type: 'string', enum: ['scheduled', 'confirmed', 'checked_in', 'in_progress', 'completed', 'cancelled', 'no_show'] },
          reason: nul({ type: 'string' }), booking_source: nul({ type: 'string' }), meeting_url: nul({ type: 'string', format: 'uri' }), cancelled_at: nul(dt), cancellation_reason: nul({ type: 'string' }), created_at: dt, updated_at: dt,
        },
      },
      AppointmentCreate: {
        type: 'object', required: ['patient_id', 'provider_id', 'start'],
        properties: { patient_id: uuid, provider_id: uuid, start: { type: 'string', description: 'Practice local time (2026-03-02T09:30:00), or with an offset (converted).' }, appointment_type_id: { type: 'string', description: 'Sets the type and length.' }, duration_minutes: { type: 'integer', minimum: 5, maximum: 480, description: 'When no type is given.' }, location_id: uuid, reason: { type: 'string', maxLength: 1000 }, status: { type: 'string', enum: ['scheduled', 'confirmed'], default: 'scheduled' } },
      },
      AppointmentUpdate: { type: 'object', properties: { start: { type: 'string' }, provider_id: uuid, status: { type: 'string', enum: ['scheduled', 'confirmed', 'checked_in', 'in_progress', 'completed', 'no_show'] }, reason: nul({ type: 'string' }), location_id: nul(uuid) } },
      Availability: { type: 'object', properties: { provider_id: uuid, timezone: nul({ type: 'string' }), duration_minutes: { type: 'integer' }, data: { type: 'array', items: { type: 'object', properties: { start: { type: 'string' }, end: { type: 'string' } } } } } },
      Invoice: {
        type: 'object', properties: {
          id: uuid, object: { const: 'invoice' }, number: { type: 'string' }, patient_id: uuid, provider_id: nul(uuid), status: { type: 'string' }, currency: { type: 'string' },
          issue_date: nul({ type: 'string', format: 'date' }), due_date: nul({ type: 'string', format: 'date' }), subtotal: { type: 'number' }, discount: { type: 'number' }, tax: { type: 'number' }, total: { type: 'number' }, amount_paid: { type: 'number' }, balance_due: { type: 'number' },
          items: { type: 'array', description: 'Only on GET /invoices/{id}.', items: { type: 'object', properties: { description: { type: 'string' }, quantity: { type: 'number' }, unit_price: { type: 'number' }, discount_percent: { type: 'number' }, total: { type: 'number' }, procedure_code: nul({ type: 'string' }), diagnosis_code: nul({ type: 'string' }) } } },
          created_at: dt, updated_at: dt,
        },
      },
      Payment: { type: 'object', properties: { id: uuid, object: { const: 'payment' }, number: nul({ type: 'string' }), invoice_id: nul(uuid), patient_id: uuid, amount: { type: 'number' }, refunded_amount: { type: 'number' }, currency: { type: 'string' }, method: nul({ type: 'string' }), status: { type: 'string' }, reference: nul({ type: 'string' }), paid_at: dt, created_at: dt } },
      WebhookEndpoint: { type: 'object', properties: { id: uuid, object: { const: 'webhook_endpoint' }, url: { type: 'string', format: 'uri' }, description: nul({ type: 'string' }), events: { type: 'array', items: ref('WebhookEventType') }, enabled: { type: 'boolean' }, disabled_reason: nul({ type: 'string' }), secret_prefix: { type: 'string' }, expires_at: nul(dt), expired: { type: 'boolean' }, last_success_at: nul(dt), last_failure_at: nul(dt), created_at: dt } },
      WebhookCreate: { type: 'object', required: ['url', 'events'], properties: { url: { type: 'string', format: 'uri', description: 'Public HTTPS URL.' }, events: { type: 'array', minItems: 1, items: ref('WebhookEventType') }, description: { type: 'string', maxLength: 200 }, expires_in_days: { type: ['integer', 'null'], enum: [1, 7, 30, 90, 180, 365, null], description: 'Time limit. An endpoint made with a key never outlives the key.' } } },
      WebhookUpdate: { type: 'object', properties: { url: { type: 'string', format: 'uri' }, events: { type: 'array', items: ref('WebhookEventType') }, description: nul({ type: 'string' }), enabled: { type: 'boolean', description: 'Turning it back on resets the failure count.' } } },
      WebhookDelivery: { type: 'object', properties: { id: uuid, event_id: { type: 'string' }, event_type: { type: 'string' }, status: { type: 'string', enum: ['pending', 'delivered', 'failed'] }, attempts: { type: 'integer' }, last_status_code: nul({ type: 'integer' }), last_error: nul({ type: 'string' }), next_attempt_at: nul(dt), delivered_at: nul(dt), created_at: dt } },
      WebhookEventType: { type: 'string', enum: ['patient.created', 'patient.updated', 'appointment.created', 'appointment.updated', 'appointment.cancelled', 'payment.received'] },
      WebhookEvent: {
        type: 'object', required: ['id', 'type', 'timestamp', 'practice_id', 'data'],
        properties: { id: { type: 'string' }, type: { oneOf: [ref('WebhookEventType'), { const: 'webhook.test' }] }, timestamp: dt, practice_id: uuid,
          data: { type: 'object', description: 'Ids only.', properties: { object: { type: 'string', enum: ['patient', 'appointment', 'payment'] }, id: uuid, patient_id: nul(uuid), invoice_id: nul(uuid) } } },
      },
    },
  },
};

// `extraErrors` is a build-time helper; never published.
for (const item of Object.values(module.exports.paths)) for (const o of Object.values(item)) delete o.extraErrors;
