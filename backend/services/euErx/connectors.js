/**
 * European and UK e-prescribing networks, one connector per country.
 *
 * None of these national services lets ordinary practice software connect on its own. Each needs:
 *   - software certification or accreditation for e-prescribing in that country, or a contract with
 *     a certified gateway provider that holds it (which is how a cloud product like this connects);
 *   - the prescriber's qualified electronic identity (smart card, e-ID or mobile ID), with which the
 *     gateway or national service signs the prescription; AureonCare never holds signing keys;
 *   - credentials and certificates issued during onboarding, entered in Settings → E-prescribing
 *     (Europe) and stored sealed (utils/secretBox).
 * `requirements` lists those for each country and `steps` how to obtain them (the "i" tip).
 *
 * Field kinds: text | url | secret (sealed, never sent back) | pem (certificate, shown) |
 * pemSecret (private key, sealed). `column` stores a secret in a sealed vendor_integration_settings
 * column; everything else goes in `settings`.
 */

const F = {
  endpoint: (help) => ({ key: 'endpoint', label: 'Gateway / service URL', kind: 'url', required: true, help }),
  tokenUrl: { key: 'token_url', label: 'OAuth token URL', kind: 'url', help: 'Where the client ID and secret are exchanged for an access token. Leave empty if the gateway uses the certificate only.' },
  clientId: { key: 'client_id', label: 'Client ID', kind: 'text', column: 'client_id' },
  clientSecret: { key: 'client_secret', label: 'Client secret', kind: 'secret', column: 'client_secret' },
  username: { key: 'username', label: 'Username', kind: 'text', column: 'username', required: true },
  password: { key: 'password', label: 'Password', kind: 'secret', column: 'password', required: true },
  cert: { key: 'client_cert', label: 'Client certificate (PEM)', kind: 'pem', help: 'For mutual TLS. Paste the certificate, including the BEGIN/END lines.' },
  key: { key: 'client_key', label: 'Client certificate private key (PEM)', kind: 'pemSecret', column: 'api_secret' },
};

const CONNECTORS = {
  DE: {
    country: 'DE', countryName: 'Germany', network: 'E-Rezept', operator: 'gematik (Telematikinfrastruktur)',
    flow: 'erezept-task',
    patientId: { label: 'Versichertennummer (KVNR)', pattern: '^[A-Z][0-9]{9}$', example: 'A123456789' },
    prescriberId: { label: 'LANR (lifelong doctor number)', pattern: '^[0-9]{9}$', example: '123456789' },
    productCode: { system: 'http://fhir.de/CodeSystem/ifa/pzn', label: 'PZN' },
    fields: [
      F.endpoint('The FHIR address of your TI gateway (TI-Gateway / TI as a Service) or the E-Rezept-Fachdienst behind your Konnektor.'),
      F.tokenUrl, F.clientId, F.clientSecret,
      { key: 'telematik_id', label: 'Telematik-ID of the practice (SMC-B)', kind: 'text', required: true },
      { key: 'bsnr', label: 'BSNR (Betriebsstättennummer)', kind: 'text', required: true, pattern: '^[0-9]{9}$' },
      { key: 'mandant_id', label: 'Konnektor MandantId', kind: 'text' },
      { key: 'client_system_id', label: 'Konnektor ClientSystemId', kind: 'text' },
      { key: 'workplace_id', label: 'Konnektor WorkplaceId', kind: 'text' },
      F.cert, F.key,
    ],
    requirements: [
      'Access to the Telematikinfrastruktur: a Konnektor in the practice, or a TI-Gateway / TI-as-a-Service contract.',
      'SMC-B (practice card) and an eHBA (electronic health professional card) for each prescriber; the eHBA makes the qualified signature (comfort signature for batches).',
      'Card terminals registered with the Konnektor or gateway.',
      'For statutory-insurance prescriptions: software listed by the KBV for E-Rezept, or a gateway provider whose certified module creates the signed KBV bundle.',
    ],
    steps: [
      'Order an SMC-B for the practice and an eHBA for each doctor (from your Kassenärztliche Vereinigung / card issuer).',
      'Contract a TI gateway provider (or use your Konnektor) and ask for API access for E-Rezept: you receive the FHIR URL, client ID/secret and, if used, a client certificate.',
      'Note the Telematik-ID from the SMC-B and the Konnektor context (MandantId, ClientSystemId, WorkplaceId).',
      'Enter them here, choose Sandbox, run the test, then switch to Production.',
      'Each prescriber enters their LANR once (asked on the first send). Patients need their KVNR from the health insurance card.',
    ],
  },
  FR: {
    country: 'FR', countryName: 'France', network: 'Ordonnance numérique', operator: 'Assurance Maladie (CNAM)',
    flow: 'fhir-bundle',
    patientId: { label: 'NIR (numéro de sécurité sociale, 15 chiffres)', pattern: '^[12][0-9]{12}[0-9]{2}$', example: '185057800608436' },
    prescriberId: { label: 'Numéro RPPS', pattern: '^[0-9]{11}$', example: '10001234567' },
    productCode: { system: 'urn:oid:1.2.250.1.213.2.3.1', label: 'CIP13' },
    fields: [
      F.endpoint('The e-prescription API address given at onboarding (or by your certified gateway).'),
      F.tokenUrl, { ...F.clientId, required: true, label: 'Pro Santé Connect client ID' }, { ...F.clientSecret, required: true, label: 'Pro Santé Connect client secret' },
      { key: 'finess', label: 'FINESS or structure ID', kind: 'text', required: true },
      { key: 'cnda_authorisation', label: 'CNDA authorisation number (software)', kind: 'text' },
      F.cert, F.key,
    ],
    requirements: [
      'Software homologated by the CNDA (GIE SESAM-Vitale) for ordonnance numérique, or a contract with a homologated gateway.',
      'Prescribers authenticate with a CPS card or e-CPS app through Pro Santé Connect.',
      'Registration of the structure (FINESS or SIRET) and each prescriber (RPPS).',
    ],
    steps: [
      'Ask your homologated gateway provider (or the GIE SESAM-Vitale, if certifying yourselves) for e-prescription API access.',
      'Register an application with Pro Santé Connect (ANS) to get a client ID and secret.',
      'Enter the API URL, the Pro Santé Connect credentials and the FINESS number here.',
      'Test in Sandbox, then switch to Production.',
      'Each prescriber enters their RPPS number once. Patients need their NIR (carte Vitale).',
    ],
  },
  IT: {
    country: 'IT', countryName: 'Italy', network: 'Ricetta dematerializzata', operator: 'Sistema Tessera Sanitaria (SOGEI) or the regional system (SAR)',
    flow: 'fhir-bundle',
    patientId: { label: 'Codice fiscale', pattern: '^[A-Z]{6}[0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{3}[A-Z]$', example: 'RSSMRA80A01H501U' },
    prescriberId: { label: 'Codice fiscale del medico', pattern: '^[A-Z0-9]{16}$', example: 'BNCLRA75C41F205X' },
    productCode: { system: 'urn:oid:2.16.840.1.113883.2.9.6.1.5', label: 'AIC' },
    fields: [
      F.endpoint('The address of the Sistema TS or regional (SAR) prescription service, or of your accredited gateway.'),
      F.username, F.password,
      { key: 'pincode', label: 'PIN code (pincode)', kind: 'secret', column: 'api_key', required: true },
      { key: 'region_code', label: 'Codice regione', kind: 'text', required: true, pattern: '^[0-9]{3}$' },
      { key: 'asl_code', label: 'Codice ASL', kind: 'text', required: true, pattern: '^[0-9]{3}$' },
      { key: 'sanitel_cert', label: 'SanitelCF certificate (PEM, to encrypt the PIN and codice fiscale)', kind: 'pem' },
      F.cert, F.key,
    ],
    requirements: [
      'Sistema TS credentials (username, password, pincode) issued to each prescriber by the ASL / region.',
      'Software enabled for the regional or SOGEI ricetta dematerializzata services, or an accredited gateway.',
      'Private (non-SSN) prescriptions: the ricetta elettronica bianca through the same service.',
    ],
    steps: [
      'Ask your ASL for Sistema TS credentials and the pincode for electronic prescriptions.',
      'Download the SanitelCF certificate from the Sistema TS portal.',
      'Get the service address from your region (SAR) or accredited gateway, plus any client certificate.',
      'Enter everything here, test in Sandbox, then switch to Production.',
      'Patients need their codice fiscale (tessera sanitaria). The prescriber\'s codice fiscale is asked on the first send.',
    ],
  },
  ES: {
    country: 'ES', countryName: 'Spain', network: 'Receta electrónica', operator: 'Your autonomous community, or a private e-prescription platform',
    flow: 'fhir-bundle',
    patientId: { label: 'CIP (tarjeta sanitaria) or DNI/NIE', pattern: '^[A-Z0-9]{8,16}$', example: 'BBBB123456789012' },
    prescriberId: { label: 'Número de colegiado', pattern: '^[0-9]{6,9}$', example: '282812345' },
    productCode: { system: 'urn:oid:2.16.724.4.21.5.1', label: 'Código Nacional (CN)' },
    fields: [
      F.endpoint('The receta electrónica service of your autonomous community, or of the private platform you joined.'),
      F.tokenUrl, F.clientId, F.clientSecret,
      { key: 'community', label: 'Autonomous community or platform', kind: 'text', required: true },
      { key: 'centre_code', label: 'Centre code (código de centro)', kind: 'text' },
      { ...F.cert, required: true }, { ...F.key, required: true },
    ],
    requirements: [
      'Public prescriptions: integration approved by the autonomous community\'s health service.',
      'Private prescriptions: a validated private receta electrónica platform, with the prescriber validated by their Colegio (OMC prescriber validation).',
      'A qualified certificate (FNMT, DNIe or a corporate certificate) for the connection and signature.',
    ],
    steps: [
      'Choose the route: your community\'s health service (public) or a private receta electrónica platform.',
      'Have each prescriber validated by their Colegio de Médicos for electronic prescribing.',
      'Obtain the service URL, client credentials and a qualified client certificate.',
      'Enter them here, test in Sandbox, then switch to Production.',
      'Patients need their CIP or DNI/NIE.',
    ],
  },
  PT: {
    country: 'PT', countryName: 'Portugal', network: 'Receita Sem Papel (PEM)', operator: 'SPMS',
    flow: 'fhir-bundle',
    patientId: { label: 'Número de utente (SNS)', pattern: '^[0-9]{9}$', example: '123456789' },
    prescriberId: { label: 'Número da cédula profissional', pattern: '^[0-9]{3,8}$', example: '54321' },
    productCode: { system: 'urn:oid:2.16.620.1.101.10.4.2', label: 'CNPEM' },
    fields: [
      F.endpoint('The PEM service address given by SPMS at accreditation, or by your accredited gateway.'),
      F.tokenUrl, { ...F.clientId, required: true }, { ...F.clientSecret, required: true },
      { key: 'local_prescricao', label: 'Local de prescrição (entity code)', kind: 'text', required: true },
      { key: 'software_id', label: 'Accredited software ID', kind: 'text' },
      F.cert, F.key,
    ],
    requirements: [
      'Software accredited by SPMS for electronic prescribing, or an accredited gateway.',
      'Prescribers registered with their Ordem and authenticated with Cartão de Cidadão or Chave Móvel Digital.',
      'A registered place of prescription (local de prescrição).',
    ],
    steps: [
      'Apply to SPMS (or your accredited gateway) for PEM access; you receive credentials and the service URL.',
      'Register the practice as a local de prescrição.',
      'Enter the details here, test in Sandbox, then switch to Production.',
      'The patient receives the prescription number, access code and option code by SMS from the national service.',
    ],
  },
  SE: {
    country: 'SE', countryName: 'Sweden', network: 'E-recept', operator: 'E-hälsomyndigheten',
    flow: 'fhir-bundle',
    patientId: { label: 'Personnummer (12 siffror)', pattern: '^[0-9]{12}$', example: '198001011234' },
    prescriberId: { label: 'Förskrivarkod', pattern: '^[0-9]{7}$', example: '1234567' },
    productCode: { system: 'urn:oid:1.2.752.129.2.1.5.1', label: 'NPL-id' },
    fields: [
      F.endpoint('The prescription service address from E-hälsomyndigheten (or your connected gateway).'),
      { key: 'hsa_id', label: 'HSA-id of the care unit', kind: 'text', required: true },
      { key: 'workplace_code', label: 'Arbetsplatskod', kind: 'text', required: true },
      { ...F.cert, required: true, label: 'SITHS function certificate (PEM)' }, { ...F.key, required: true, label: 'SITHS function certificate private key (PEM)' },
    ],
    requirements: [
      'A connection agreement with E-hälsomyndigheten and a system test of the integration.',
      'A SITHS function certificate for the system, and SITHS e-identification for each prescriber.',
      'HSA-ids for the care unit and prescribers, and a workplace code (arbetsplatskod).',
    ],
    steps: [
      'Apply to E-hälsomyndigheten for connection to the prescription services.',
      'Order a SITHS function certificate (Inera) and register the care unit in HSA.',
      'Enter the service address, HSA-id, workplace code and certificate here.',
      'Test in Sandbox, then switch to Production. Each prescriber enters their förskrivarkod once.',
    ],
  },
  GB: {
    country: 'GB', countryName: 'United Kingdom (England)', network: 'NHS EPS', operator: 'NHS England (Electronic Prescription Service)',
    flow: 'nhs-eps',
    patientId: { label: 'NHS number', pattern: '^[0-9]{10}$', example: '9449304130', checksum: 'nhs' },
    prescriberId: { label: 'Professional registration number (GMC, NMC, GPhC, HCPC)', pattern: '^[A-Z0-9]{6,12}$', example: 'G1234567' },
    productCode: { system: 'http://snomed.info/sct', label: 'dm+d code (SNOMED CT)', required: true, pattern: '^[0-9]{6,18}$', example: '39732311000001104' },
    fields: [
      F.endpoint('The EPS FHIR API base on the NHS API platform, e.g. https://int.api.service.nhs.uk/electronic-prescriptions/FHIR/R4 (integration) or the production address after assurance.'),
      F.tokenUrl, { ...F.clientId, required: true, label: 'NHS API platform application key (client ID)' }, { ...F.clientSecret, label: 'NHS API platform application secret' },
      { key: 'ods_code', label: 'ODS code of the practice', kind: 'text', required: true, pattern: '^[A-Z0-9]{3,6}$' },
      { key: 'session_urid', label: 'NHSD-Session-URID (the prescriber role on the smartcard / CIS2)', kind: 'text' },
      { key: 'signing_service_url', label: 'Signing service URL (smartcard / CIS2 signing)', kind: 'url', help: 'EPS prescriptions are signed with the prescriber\'s NHS smartcard or CIS2 credential. Enter the address of your signing service; it receives the digest from $prepare and returns the signature.' },
    ],
    requirements: [
      'Onboarding with NHS England for the EPS FHIR prescribing API: DTAC, clinical safety (DCB0129 for the supplier, DCB0160 for the practice), the Supplier Conformance Assessment List (SCAL) and EPS compliance testing in the integration environment.',
      'NHS CIS2 authentication for each prescriber, and an NHS smartcard or CIS2 authenticator to sign prescriptions.',
      'An ODS code for the practice, and each prescriber registered in the Spine directory (SDS) with a prescribing role.',
      'Prescribed items coded in dm+d (the NHS Dictionary of Medicines and Devices).',
      'England only: Wales, Scotland and Northern Ireland run their own systems.',
    ],
    steps: [
      'Register on the NHS developer hub (digital.nhs.uk/developer) and create an application for the Electronic Prescription Service FHIR API in the integration environment.',
      'Complete NHS England onboarding: DTAC, DCB0129 / DCB0160 clinical safety, SCAL and EPS conformance testing.',
      'Set up NHS CIS2 sign-in and smartcard (or CIS2) signing for prescribers; enter your signing service address.',
      'Enter the API address, application key and secret, the token URL and the practice ODS code here. Test in Sandbox, then switch to Production after NHS England approval.',
      'Each prescriber enters their professional registration number once. Patients need their NHS number; each item needs its dm+d code.',
    ],
  },
  EU: {
    country: 'EU', countryName: 'Other EU / EEA country', network: 'FHIR e-prescription gateway', operator: 'Your national service or gateway (HL7 Europe / MyHealth@EU profiles)',
    flow: 'fhir-bundle',
    patientId: { label: 'National health or insurance number', pattern: '^[A-Za-z0-9 .-]{4,30}$', example: '' },
    prescriberId: { label: 'Prescriber registration number', pattern: '^[A-Za-z0-9 .-]{3,30}$', example: '' },
    productCode: { system: 'urn:oid:product', label: 'National product code' },
    fields: [
      F.endpoint('The FHIR base address of the national service or gateway.'),
      F.tokenUrl, F.clientId, F.clientSecret,
      { key: 'organisation_id', label: 'Organisation identifier', kind: 'text' },
      F.cert, F.key,
    ],
    requirements: [
      'A national e-prescription service or certified gateway that accepts FHIR R4 MedicationRequest bundles.',
      'Whatever certification and prescriber e-identity the country requires.',
    ],
    steps: [
      'Ask your national e-health agency or gateway provider for FHIR API access.',
      'Enter the base URL, credentials and certificate here.',
      'Test in Sandbox, then switch to Production.',
    ],
  },
};

// Countries whose practices may use these connectors (EU + EEA + CH).
// GB (England: NHS EPS) is included although outside the EU.
const EUROPE = new Set(['GB', 'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'IS', 'LI', 'NO', 'CH']);

/** The connector for a practice country: its own if there is one, else the generic FHIR gateway. */
const defaultFor = (country) => (CONNECTORS[country] ? country : 'EU');

module.exports = { CONNECTORS, EUROPE, defaultFor };
