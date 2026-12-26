// Numbers that show whether the workflow helps: how much the reviewer had to fix,
// how consistent the terms are, and how long review took.
import { checkTranslation } from './checks.mjs';
import { findTerms, missingTerms } from './glossary.mjs';

export function buildReport(project, glossary) {
  const s = project.sentences;
  const translated = s.filter((x) => x.machine != null);
  const approved = s.filter((x) => x.status === 'approved');
  const edited = translated.filter((x) => (x.target || '').trim() !== (x.machine || '').trim());
  const machineFlags = (x) => x.machineFlags || (x.flags || []).map((f) => f.code);
  const flaggedByMachine = translated.filter((x) => machineFlags(x).length);
  const stillFlagged = s.filter((x) => checkTranslation(x.source, x.target, glossary).length);

  let termUses = 0;
  let termOk = 0;
  for (const x of s) {
    const found = findTerms(x.source, glossary).length;
    termUses += found;
    termOk += found - missingTerms(x.source, x.target || '', glossary).length;
  }
  const flagCounts = {};
  for (const x of flaggedByMachine) for (const c of machineFlags(x)) flagCounts[c] = (flagCounts[c] || 0) + 1;

  const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);
  return {
    project: project.name,
    sourceFormat: project.format,
    sentences: s.length,
    translated: translated.length,
    approved: approved.length,
    editedByReviewer: edited.length,
    editedPercent: pct(edited.length, translated.length),
    flaggedByChecks: flaggedByMachine.length,
    flagCounts,
    stillFlaggedAfterReview: stillFlagged.length,
    glossaryConsistencyPercent: termUses ? pct(termOk, termUses) : null,
    reviewMinutes: Math.round((project.reviewSeconds || 0) / 6) / 10,
    translationSeconds: project.translationSeconds ?? null,
    model: project.model,
    reviewer: project.reviewer || '',
    provenance: `Machine translation (${project.model}, local) reviewed by a human${project.reviewer ? `: ${project.reviewer}` : ''}. Final wording must be approved by the content team.`,
    createdAt: project.createdAt,
    exportedAt: new Date().toISOString(),
  };
}
