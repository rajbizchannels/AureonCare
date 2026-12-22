// A small marker for a record that names a catalogue entry (appointment type, form template,
// service, service category) which has since been turned off or deleted. The record keeps
// the entry; this only says it is no longer offered.

/** 'deleted', 'inactive' or null, from the flags a list or join returns. */
export const catalogueStatus = ({ deletedAt, isActive } = {}) => {
  if (deletedAt) return 'deleted';
  if (isActive === false) return 'inactive';
  return null;
};

/** " (deleted)", " (inactive)", " (renamed to X)" or "" to put after the entry's name. */
export const statusSuffix = (status, t = {}, currentName = null) => {
  if (status === 'renamed') return currentName ? ` (${t.renamedTo || 'renamed to'} ${currentName})` : ` (${(t.renamed || 'renamed').toLowerCase()})`;
  if (status === 'deleted') return ` (${(t.deleted || 'deleted').toLowerCase()})`;
  if (status === 'inactive') return ` (${(t.inactive || 'inactive').toLowerCase()})`;
  return '';
};
