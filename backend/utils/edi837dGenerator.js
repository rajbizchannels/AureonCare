/**
 * 837D (dental) entry points, kept for existing callers. The generator itself is utils/edi837.js,
 * shared with the 837P.
 */
const X = require('./edi837');

/** Older callers pass the patient as the subscriber (self); map that to the shared model. */
function normalise(c) {
  if (c.subscriber) return c;
  return { ...c, subscriber: c.patient, patient: { ...(c.patient || {}), relationship: 'self' } };
}

module.exports = {
  generate837D: (c, env) => X.generate837(normalise(c), env, 'D'),
  missingFor: (c) => X.missingFor(normalise(c), 'D'),
  universalTooth: X.universalTooth,
  surfaceCodes: X.surfaceCodes,
};
