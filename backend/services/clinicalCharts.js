// Catalogues for dental charting and body-region charting (migration 112).

// ── Dental: FDI two-digit tooth numbers (ISO 3950), with the Universal (US) number alongside ──
const PERMANENT = [];
for (const q of [1, 2, 3, 4]) for (let t = 1; t <= 8; t += 1) PERMANENT.push(`${q}${t}`);
const PRIMARY = [];
for (const q of [5, 6, 7, 8]) for (let t = 1; t <= 5; t += 1) PRIMARY.push(`${q}${t}`);
const TEETH = new Set([...PERMANENT, ...PRIMARY]);

/** FDI → Universal: permanent 1–32 (upper right 18 = 1 … lower right 48 = 32), primary A–T. */
function universalNumber(fdi) {
  const q = Number(String(fdi)[0]); const t = Number(String(fdi)[1]);
  if (q === 1) return String(9 - t);
  if (q === 2) return String(8 + t);
  if (q === 3) return String(25 - t);
  if (q === 4) return String(24 + t);
  const letters = 'ABCDEFGHIJKLMNOPQRST';
  if (q === 5) return letters[5 - t];
  if (q === 6) return letters[4 + t];
  if (q === 7) return letters[15 - t];
  if (q === 8) return letters[14 + t];
  return null;
}

// Surfaces: Mesial, Occlusal, Distal, Buccal/Facial, Lingual/Palatal, Incisal.
const SURFACES = ['M', 'O', 'D', 'B', 'L', 'I'];
const DENTAL_CONDITIONS = {
  caries: 'Caries', fracture: 'Fracture', missing: 'Missing', impacted: 'Impacted', mobility: 'Mobility',
  periapical_lesion: 'Periapical lesion', wear: 'Wear / erosion', sensitivity: 'Sensitivity',
  filling: 'Filling', crown: 'Crown', root_canal: 'Root canal treated', implant: 'Implant', bridge_pontic: 'Bridge pontic',
  bridge_abutment: 'Bridge abutment', veneer: 'Veneer', sealant: 'Sealant', denture: 'Denture',
  extraction: 'Extraction', scaling: 'Scaling / cleaning', other: 'Other',
};

function validateDental(b) {
  const tooth = String(b.tooth || '').trim();
  if (!TEETH.has(tooth)) return 'Tooth must be an FDI number (11–48, or 51–85 for primary teeth).';
  const surfaces = Array.isArray(b.surfaces) ? [...new Set(b.surfaces.map((s) => String(s).toUpperCase()))] : [];
  if (surfaces.some((s) => !SURFACES.includes(s))) return `Surfaces are ${SURFACES.join(', ')}.`;
  const entryType = b.entry_type || b.entryType;
  if (!['condition', 'existing', 'planned', 'completed'].includes(entryType)) return 'entry_type is condition, existing, planned or completed.';
  if (b.condition && !DENTAL_CONDITIONS[b.condition]) return 'Unknown condition.';
  if (b.fee != null && b.fee !== '' && !(Number(b.fee) >= 0)) return 'Fee must be zero or more.';
  return null;
}

// ── Body map: regions on a front and a back figure ──
const REGIONS = {
  front: {
    head: 'Head', face: 'Face', neck_front: 'Neck (front)', chest: 'Chest', abdomen: 'Abdomen', pelvis: 'Pelvis / groin',
    right_shoulder: 'Right shoulder', left_shoulder: 'Left shoulder', right_upper_arm: 'Right upper arm', left_upper_arm: 'Left upper arm',
    right_elbow: 'Right elbow', left_elbow: 'Left elbow', right_forearm: 'Right forearm', left_forearm: 'Left forearm',
    right_hand: 'Right hand / wrist', left_hand: 'Left hand / wrist', right_hip: 'Right hip', left_hip: 'Left hip',
    right_thigh: 'Right thigh', left_thigh: 'Left thigh', right_knee: 'Right knee', left_knee: 'Left knee',
    right_lower_leg: 'Right lower leg', left_lower_leg: 'Left lower leg', right_foot: 'Right foot / ankle', left_foot: 'Left foot / ankle',
  },
  back: {
    scalp: 'Scalp / back of head', neck_back: 'Neck (back)', cervical_spine: 'Cervical spine', thoracic_spine: 'Thoracic spine',
    lumbar_spine: 'Lumbar spine', sacrum: 'Sacrum / coccyx', upper_back: 'Upper back', lower_back: 'Lower back',
    right_scapula: 'Right shoulder blade', left_scapula: 'Left shoulder blade', right_si_joint: 'Right sacroiliac joint', left_si_joint: 'Left sacroiliac joint',
    right_buttock: 'Right buttock', left_buttock: 'Left buttock', right_hamstring: 'Right back of thigh', left_hamstring: 'Left back of thigh',
    right_calf: 'Right calf', left_calf: 'Left calf', right_heel: 'Right heel', left_heel: 'Left heel',
    right_arm_back: 'Right arm (back)', left_arm_back: 'Left arm (back)',
  },
};
const FINDING_TYPES = {
  // dermatology
  lesion: 'Lesion', mole: 'Mole / naevus', rash: 'Rash', wound: 'Wound', scar: 'Scar', ulcer: 'Ulcer', burn: 'Burn', swelling: 'Swelling',
  // musculoskeletal / chiropractic
  pain: 'Pain', tenderness: 'Tenderness', subluxation: 'Subluxation / joint dysfunction', restriction: 'Restricted motion',
  spasm: 'Muscle spasm', trigger_point: 'Trigger point', numbness: 'Numbness / tingling', adjustment: 'Adjustment given',
  // complementary
  acupuncture_point: 'Acupuncture point', other: 'Other',
};

function validateBody(b) {
  const view = b.body_view || b.bodyView;
  if (!REGIONS[view]) return 'body_view is front or back.';
  if (!REGIONS[view][b.region]) return `Unknown ${view} region.`;
  const type = b.finding_type || b.findingType;
  if (!FINDING_TYPES[type]) return 'Unknown finding type.';
  for (const k of ['x', 'y']) if (b[k] != null && b[k] !== '' && !(Number(b[k]) >= 0 && Number(b[k]) <= 100)) return `${k} is a percentage of the figure (0–100).`;
  if (b.severity != null && b.severity !== '' && !(Number.isInteger(Number(b.severity)) && Number(b.severity) >= 0 && Number(b.severity) <= 10)) return 'Severity is 0–10.';
  if (b.size_mm != null && b.size_mm !== '' && !(Number(b.size_mm) >= 0)) return 'Size must be zero or more.';
  return null;
}

module.exports = {
  PERMANENT, PRIMARY, TEETH, SURFACES, DENTAL_CONDITIONS, universalNumber, validateDental,
  REGIONS, FINDING_TYPES, validateBody,
};
