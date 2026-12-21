// What kind of practice this is, from its chosen specialties (Practice Setup →
// practices.setup.specialtyCodes), and which clinical features that turns on.
//
// The frontend mirrors this in src/utils/clinicalFeatures.js — keep the lists in step.

const FEATURE_SPECIALTIES = {
  // Psychotherapy notes: mental-health practices only.
  psychotherapyNotes: ['behavioral_health', 'psychiatry'],
  dentalChart: ['dentistry', 'orthodontics', 'endodontics', 'periodontics', 'oral_surgery'],
  bodyChart: ['dermatology', 'chiropractic', 'osteopathy', 'physiotherapy', 'complementary_medicine', 'orthopaedics', 'podiatry', 'plastic_surgery', 'sports_medicine', 'spine_surgery', 'joint_replacement'],
  outcomeMeasures: ['behavioral_health', 'psychiatry', 'general_practice', 'internal_medicine', 'geriatrics', 'chiropractic', 'physiotherapy', 'osteopathy', 'complementary_medicine', 'sports_medicine', 'obstetrics_gynae'],
  // Meal plans: nutrition practices only (dietitians and nutritionists).
  mealPlans: ['nutrition'],
  // Food diary: wherever meal plans are on (patients log meals in the portal; reviewed in the chart).
  foodDiary: ['nutrition'],
  // Classes and groups the patient can book in the portal: group therapy, antenatal, exercise and nutrition classes.
  groupClasses: ['nutrition', 'behavioral_health', 'psychiatry', 'physiotherapy', 'complementary_medicine', 'chiropractic', 'osteopathy', 'sports_medicine', 'obstetrics_gynae', 'fertility'],
  // Shared group notes (one note per session, filed into each member's chart): specialties that run
  // clinical or therapeutic groups. Education-only classes (antenatal, fertility) are not charted this way.
  groupNotes: ['behavioral_health', 'psychiatry', 'nutrition', 'physiotherapy', 'complementary_medicine', 'chiropractic', 'osteopathy', 'sports_medicine'],
  // X-rays, intra-oral images and scans, with a viewer.
  imaging: ['dentistry', 'orthodontics', 'endodontics', 'periodontics', 'oral_surgery', 'chiropractic', 'osteopathy', 'physiotherapy', 'orthopaedics', 'podiatry', 'sports_medicine', 'spine_surgery', 'joint_replacement', 'rheumatology', 'radiology'],
  // Clozapine, lithium, valproate, carbamazepine and antipsychotic monitoring with alerts.
  medicationMonitoring: ['psychiatry'],
  // Remedy library and the chart's Remedies tab: the Homeopathy specialty only (not all complementary medicine).
  homeopathy: ['homeopathy'],
  // Herbal formula builder and the chart's Herbal formulas tab: TCM, naturopathy and Western herbal practice.
  herbalFormulas: ['complementary_medicine'],
};

async function specialtyCodes(pool, practiceId) {
  if (!practiceId) return [];
  try {
    const { rows: [p] } = await pool.query('SELECT setup FROM public.practices WHERE id::text = $1::text', [practiceId]);
    const codes = p && p.setup && Array.isArray(p.setup.specialtyCodes) ? p.setup.specialtyCodes : [];
    return codes.map(String);
  } catch { return []; }
}

const featuresFor = (codes) => Object.fromEntries(Object.entries(FEATURE_SPECIALTIES)
  .map(([k, list]) => [k, codes.some((c) => list.includes(c))]));

async function practiceFeatures(pool, practiceId) {
  const codes = await specialtyCodes(pool, practiceId);
  return { specialtyCodes: codes, ...featuresFor(codes), mentalHealth: featuresFor(codes).psychotherapyNotes };
}

/** Express guard: 403 unless the practice's specialties turn `feature` on. */
const requireFeature = (feature, message) => async (req, res, next) => {
  try {
    const practiceId = (req.tenant && req.tenant.practiceId) || (req.user && req.user.practice_id);
    const f = await practiceFeatures(req.app.locals.pool, practiceId);
    if (f[feature]) return next();
    return res.status(403).json({ error: message || 'This feature is not enabled for your practice\'s specialty.', code: 'feature_not_enabled', feature });
  } catch (e) { return next(e); }
};

module.exports = { FEATURE_SPECIALTIES, specialtyCodes, featuresFor, practiceFeatures, requireFeature };
