# Repertory data: sources and licence

The files in this folder are derived, unchanged in content, from the SQL dump shipped with
OOREP (Open Online Repertory, https://github.com/nondeterministic/oorep), converted to a compact
tab-separated form (one rubric per line: id, chapter, full rubric path, remedies with grades 1–3).

| File | Repertory | Author / publisher | Licence (as stated by the source) |
|---|---|---|---|
| `publicum.tsv.gz` | Repertorium Publicum (English), version 0.5 | Vladimir Polony, 2008, Banská Bystrica, Slovakia | GPL v3, as part of the OpenRep source code |
| `kent-de.tsv.gz` | Kents Repertorium [deutsch], translation of J. T. Kent's *Repertory of the Homoeopathic Materia Medica* | Bildungswerk für therapeutische Berufe / Joscha Körschgen, 2012 | GPL v3, as part of the fork of the OpenRep program published on GitHub |
| `remedies.tsv` | Remedy abbreviations and names used by both | OOREP | GPL v3 |

J. T. Kent's original *Repertory of the Homoeopathic Materia Medica* (1897) is in the public domain.

The full text of the GNU General Public License, version 3, is in `GPL-3.0.txt` in this folder.

AureonCare uses these files on its servers to answer repertory searches; the data are kept as
separate files and are not compiled into AureonCare's code. Anyone who receives a copy of these
files receives them under GPL v3.

Regenerate with `node backend/scripts/build-repertory-data.js <path to oorep.sql.gz>`.
