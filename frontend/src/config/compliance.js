// HIPAA badge wording (docs/compliance/HIPAA_ASSESSMENT.md). Build with REACT_APP_HIPAA_BAAS_SIGNED=true
// only once Supabase, Vercel and Google Workspace have signed Business Associate Agreements and the
// administrative safeguards are in place; until then the badge says "HIPAA safeguards".
export const HIPAA_BAAS_SIGNED = process.env.REACT_APP_HIPAA_BAAS_SIGNED === 'true';
