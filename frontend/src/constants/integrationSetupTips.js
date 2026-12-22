/**
 * Setup steps shown by the "i" (components/common/InfoTip) next to each integration whose setup
 * needs more than a username and password: OAuth apps, API keys with IDs, webhooks, phone-number
 * IDs, redirect URIs, account/submitter numbers, certificates, enrolment agreements.
 *
 * All copy lives here. Keep each tip short: where to sign up, which console page, which values
 * to copy, which URL to paste, and what approval is needed. URLs this installation knows are
 * filled in from integrationUrls().
 */

const trimSlash = (s) => String(s || '').replace(/\/+$/, '');

/**
 * The web app's origin and the API's origin, as this browser sees them. The API origin is taken
 * from REACT_APP_SVC_URL when that is an absolute URL (separate API host), else the app's origin.
 */
export function integrationUrls() {
  const appOrigin = typeof window !== 'undefined' && window.location ? trimSlash(window.location.origin) : '';
  let apiOrigin = appOrigin;
  const svc = process.env.REACT_APP_SVC_URL;
  if (svc && /^https?:\/\//i.test(svc)) {
    try { apiOrigin = new URL(svc).origin; } catch { /* keep the app origin */ }
  }
  return { appOrigin, apiOrigin };
}

const oauthCallback = (apiOrigin, provider) => `${apiOrigin}/api/integrations/oauth/${provider}/callback`;

const TIPS = {
  // ── Clearinghouse ─────────────────────────────────────────────────────────────────────────
  optum: () => ({
    title: 'Optum (clearinghouse)',
    steps: [
      'Sign a clearinghouse agreement with Optum (formerly Change Healthcare) and ask for API access for eligibility and claims.',
      'In the Optum developer portal, create an app for Medical Network Eligibility and Claims, and copy its client ID and client secret.',
      'Paste them here. Leave the environment on Sandbox until Optum approves production.',
      'Save, click Test connection, then click "Use as clearinghouse".',
      'For automatic ERAs, ask Optum to add the Medical Network Reports API to the same app and enrol for ERAs with each payer.',
    ],
    note: 'Some payers need separate enrolment through Optum before they accept your claims or send you ERAs.',
  }),
  availity: () => ({
    title: 'Availity (clearinghouse)',
    steps: [
      'The practice needs an Availity Essentials account. Accept Availity\'s API terms and any payer enrolment it asks for.',
      'Sign in at developer.availity.com and create an application. Subscribe it to the Demo plan for sandbox, with the Coverages and Claim Statuses APIs.',
      'Copy the application\'s client ID (API key) and client secret, then paste them here.',
      'Keep Sandbox until Availity moves the app to a production plan. Then switch to Production.',
      'Save, click Test connection (this only checks the token), then click "Use as clearinghouse".',
      'For automatic ERAs: in Availity Essentials, set up EDI file exchange (SFTP), enrol for ERAs with each payer, and enter the EDI username and password here. Files are read from the ReceiveFiles folder unless you name another.',
    ],
    note: 'Eligibility (with copay and deductible) and pre-authorisation requests go through the API. Claims do not: download each claim\'s 837 file and upload it in Availity.',
  }),
  ssi_group: () => ({
    title: 'SSI Group (clearinghouse)',
    steps: [
      'Contact SSI Group and sign its enrolment agreement. Enrol with each payer through SSI as it directs.',
      'SSI issues a submitter (customer) ID and a username and password. Ask SSI for the receiver ID its companion guide puts in the 837 envelope, and, to upload directly, the SFTP host, port and upload folder.',
      'Enter them here, choose Test or Production to match your SSI account, and click Save.',
      'With an SFTP host, Test connection signs in and checks the upload folder, and Submit sends each claim\'s 837 file to SSI.',
      'Without an SFTP host, download each claim\'s 837 file (it carries your submitter and receiver IDs) and upload it to SSI yourself.',
      'For automatic ERAs, enrol for ERAs with each payer through SSI and ask SSI which folder it puts 835 files in. Enter it as the ERA folder (default /outbound).',
    ],
    note: 'Real-time eligibility is not available through SSI Group in AureonCare.',
  }),

  // ── Lab & e-prescribing ──────────────────────────────────────────────────────────────────
  surescripts: () => ({
    title: 'Surescripts (e-prescribing)',
    steps: [
      'Sign a Surescripts network agreement and complete Surescripts certification for this software. Go-live needs that approval.',
      'Surescripts issues the practice an account, the endpoint URL and the username and password. Enter them here.',
      'Each prescriber needs a Surescripts SPI. Electronic prescribing of controlled substances (EPCS) needs separate certification and identity proofing.',
      'The client TLS certificate is installed on the server by your platform administrator, not on this page.',
    ],
  }),
  labcorp: () => ({
    title: 'Labcorp (lab orders)',
    steps: [
      'Ask your Labcorp representative for electronic ordering and results connectivity under your Labcorp account number.',
      'Labcorp issues API client credentials. Enter the client ID and client secret here.',
      'Give AureonCare support your Labcorp account number and facility ID so that orders are routed to your account.',
      'Use Sandbox until Labcorp validates your test orders.',
    ],
  }),

  // ── Telehealth (Settings → Telehealth Setup) ────────────────────────────────────────────
  zoom: ({ apiOrigin }) => ({
    title: 'Zoom',
    steps: [
      'Click "Connect Zoom Account" and sign in with the practice\'s Zoom account. Use a paid plan with a Zoom BAA for HIPAA.',
      'If the Zoom account restricts apps, a Zoom account admin must approve the AureonCare app in the Zoom App Marketplace.',
      `Platform administrator: register the OAuth app with this redirect URL: ${oauthCallback(apiOrigin, 'zoom')}`,
    ],
  }),
  google_meet: ({ apiOrigin }) => ({
    title: 'Google Meet',
    steps: [
      'Click "Connect Google Meet Account" and sign in with the practice\'s Google Workspace account. Sign Google\'s BAA for HIPAA.',
      'A Workspace admin may need to allow the app under Security → API controls.',
      `Platform administrator: in Google Cloud Console → APIs & Services → Credentials, add this redirect URI to the OAuth client: ${oauthCallback(apiOrigin, 'google_meet')}`,
    ],
  }),
  webex: ({ apiOrigin }) => ({
    title: 'Cisco Webex',
    steps: [
      'Click "Connect Cisco Webex Account" and sign in with the practice\'s Webex account.',
      `Platform administrator: at developer.webex.com, register an integration with this redirect URI: ${oauthCallback(apiOrigin, 'webex')}`,
    ],
  }),
  microsoft_teams: ({ apiOrigin }) => ({
    title: 'Microsoft Teams',
    steps: [
      'Sign in with a Microsoft 365 work or school account that has a Teams licence.',
      'A tenant admin may need to grant consent for the OnlineMeetings.ReadWrite permission.',
      `Platform administrator: in Microsoft Entra ID → App registrations, add this redirect URI under Web: ${oauthCallback(apiOrigin, 'microsoft_teams')}`,
    ],
  }),

  // ── Backups (Settings → Backup & Restore) ───────────────────────────────────────────────
  google_drive: ({ apiOrigin }) => ({
    title: 'Google Drive backups',
    steps: [
      'Click the settings icon and sign in with the Google account whose Drive should hold the backups.',
      `Platform administrator: enable the Google Drive API, then add this redirect URI to the OAuth client: ${oauthCallback(apiOrigin, 'google_drive')}`,
    ],
  }),
  onedrive: ({ apiOrigin }) => ({
    title: 'OneDrive backups',
    steps: [
      'Click the settings icon and sign in with the Microsoft account whose OneDrive should hold the backups.',
      `Platform administrator: in Microsoft Entra ID → App registrations, add this redirect URI with Files.ReadWrite permission: ${oauthCallback(apiOrigin, 'onedrive')}`,
    ],
  }),

  // ── Messaging and payments ───────────────────────────────────────────────────────────────
  whatsapp: ({ apiOrigin, whatsappWebhookUrl }) => ({
    title: 'WhatsApp Business',
    steps: [
      'You need a Meta Business account. Complete Meta business verification to message beyond the trial limits.',
      'Fastest route: "Connect with WhatsApp" signs you in with Facebook and picks or creates the number. Use a number that is not already in the WhatsApp app on a phone.',
      'With your own Meta app: on WhatsApp → API Setup, copy the Phone number ID and the WhatsApp Business Account ID.',
      'In Business Settings → System users, create a permanent token with whatsapp_business_messaging and whatsapp_business_management. Copy the App secret from App settings → Basic.',
      `After you connect, enter this webhook in WhatsApp → Configuration and subscribe to "messages": ${whatsappWebhookUrl || `${apiOrigin}/api/whatsapp-webhook`}. The verify token is shown on this page.`,
      'Get a message template approved by Meta, then enter its name and language here.',
    ],
  }),
  stripe_connect: () => ({
    title: 'Stripe card payments',
    steps: [
      'Click "Connect Stripe" and sign in to your Stripe account, or create one.',
      'Stripe asks for business details, a bank account for payouts and identity verification. Card payments start after Stripe approves the account.',
      'Choose the country carefully: Stripe does not allow it to be changed later.',
    ],
  }),

  // ── AI providers (keys from each provider's console) ────────────────────────────────────
  anthropic: () => ({
    title: 'Anthropic Claude',
    steps: [
      'Sign in at console.anthropic.com. Go to Settings → API keys and create a key.',
      'Paste the key here, choose a default model, then Save and Test connection.',
      'Before using patient data, sign a BAA (US) or DPA (EU) with Anthropic and tick the confirmation.',
    ],
  }),
  openai: () => ({
    title: 'OpenAI',
    steps: [
      'Sign in at platform.openai.com. Go to API keys and create a secret key for a project.',
      'Paste the key here, choose a default model, then Save and Test connection.',
      'For patient data, request a BAA from OpenAI (US) or sign its DPA (EU), and ask for zero data retention if you need it.',
    ],
  }),
  azure_openai: () => ({
    title: 'Azure OpenAI',
    steps: [
      'In the Azure portal, create an Azure OpenAI resource and deploy a model in Azure AI Foundry.',
      'On the resource\'s Keys and Endpoint page, copy KEY 1 and the endpoint URL (https://<resource>.openai.azure.com).',
      'Enter the key, the endpoint, the API version and your deployment name here.',
      'Microsoft\'s BAA/DPA covers Azure OpenAI under your Azure agreement. Confirm this before using patient data.',
    ],
  }),
  google_gemini: () => ({
    title: 'Google Gemini',
    steps: [
      'Sign in at aistudio.google.com and click "Get API key" to create a key in a Google Cloud project.',
      'Paste the key here, choose a default model, then Save and Test connection.',
      'For patient data, use a paid Google Cloud project covered by Google\'s BAA or DPA.',
    ],
  }),
  mistral: () => ({
    title: 'Mistral AI',
    steps: [
      'Sign in at console.mistral.ai. Go to API keys and create a key. A paid plan may be required.',
      'Paste the key here, choose a default model, then Save and Test connection.',
    ],
  }),
  offline: () => ({
    title: 'Self-hosted model',
    steps: [
      'Run an OpenAI-compatible model server, such as Ollama or vLLM, that the AureonCare server can reach.',
      'Enter its base URL, for example http://ollama:11434/v1. Add an API key only if your server requires one.',
      'Enter the model name it serves, then Save and Test connection.',
    ],
  }),
};

/** The tip for an integration key, with this installation's URLs filled in; null if none. */
export function getSetupTip(key, urls = integrationUrls()) {
  const make = TIPS[key];
  return make ? make(urls) : null;
}

export const SETUP_TIP_KEYS = Object.keys(TIPS);
