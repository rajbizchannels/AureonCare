# Community malware rules: notices

`community.yar` is built from YARA Forge (https://github.com/YARAHQ/yara-forge), package
"core" created 2026-12-13 (YARA-Forge 0.9.1), by
`backend/scripts/build-yara-community.mjs`.

Only rule sets under permissive licences are included. Each set's full licence text is kept
in `community.yar` directly above its rules, and every rule keeps its `author` and `reference`
meta. Messages about a match name the rule's author, as the Detection Rule License 1.1 requires.

| Rule set | Rules | Licence |
|---|---|---|
| ESET | 33 | BSD 2-Clause |
| FireEye-RT | 143 | BSD 2-Clause |
| GCTI | 89 | Apache 2.0 |
| Trellix ARC | 40 | Apache 2.0 |
| Telekom Security | 6 | MIT |
| Volexity | 139 | BSD 2-Clause |
| Dr4k0nia | 2 | Detection Rule License 1.1 |
| Elceef | 16 | MIT |
| Cod3nym | 6 | Detection Rule License 1.1 |
| DitekSHen | 575 | BSD 2-Clause |
| WithSecureLabs | 17 | BSD 2-Clause |
| SEKOIA | 619 | Detection Rule License 1.1 |
| Synacktiv | 3 | Detection Rule License 1.1 |
| Signature Base | 1010 | Detection Rule License 1.1 |

Left out on licence grounds: rule sets under the GPL (CAPE, craiu), CC BY-SA 4.0 (Malpedia) and
sets that publish no licence. Rules that only apply to programs (Windows PE, .NET, ELF, Mach-O)
are left out too, because programs are refused before these rules would matter.

To update: download the latest `yara-forge-rules-core.zip` from the YARA Forge releases page,
unzip it, and run
`node backend/scripts/build-yara-community.mjs packages/core/yara-rules-core.yar`. Re-check the
licences of any new rule sets the script reports before committing.
