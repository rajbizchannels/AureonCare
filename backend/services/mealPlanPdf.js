// A meal plan as a PDF for the patient: each day's meals, quantities and the daily totals.
const PDFDocument = require('pdfkit');
const { MEAL_LABELS, MEALS } = require('./mealPlans');

function renderMealPlan({ plan, items, summary }, patient = {}, practice = {}) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: plan.title, Author: practice.name || 'AureonCare', Creator: 'AureonCare' } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject);
    const left = 48; const W = doc.page.width - 96;
    doc.font('Helvetica-Bold').fontSize(15).fillColor('#111').text(practice.name || 'Your practice', left, 48);
    doc.moveTo(left, doc.y + 4).lineTo(left + W, doc.y + 4).lineWidth(2).strokeColor('#068573').stroke();
    doc.moveDown(0.8);
    doc.font('Helvetica-Bold').fontSize(14).text(plan.title, left);
    doc.font('Helvetica').fontSize(9.5).fillColor('#444')
      .text([[patient.first_name, patient.last_name].filter(Boolean).join(' '), plan.start_date ? `from ${String(plan.start_date).slice(0, 10)}` : null, plan.end_date ? `to ${String(plan.end_date).slice(0, 10)}` : null].filter(Boolean).join(' · '));
    if (plan.goal) doc.text(`Goal: ${plan.goal}`);
    const t = [plan.target_kcal && `${Number(plan.target_kcal)} kcal`, plan.target_protein_g && `protein ${Number(plan.target_protein_g)} g`, plan.target_carbs_g && `carbohydrate ${Number(plan.target_carbs_g)} g`, plan.target_fat_g && `fat ${Number(plan.target_fat_g)} g`].filter(Boolean);
    if (t.length) doc.text(`Daily targets: ${t.join(', ')}`);
    doc.moveDown(0.6);
    for (const d of summary.days) {
      if (doc.y > doc.page.height - 160) doc.addPage();
      doc.font('Helvetica-Bold').fontSize(11).fillColor('#068573').text(summary.days.length > 1 ? `Day ${d.day}` : 'Every day', left);
      doc.moveDown(0.2);
      for (const meal of MEALS) {
        const lines = items.filter((i) => i.meal === meal && (i.day_number === 0 || i.day_number === d.day));
        if (!lines.length) continue;
        doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#111').text(MEAL_LABELS[meal], left + 6);
        for (const i of lines) {
          doc.font('Helvetica').fontSize(9).fillColor('#222')
            .text(`• ${i.name} — ${Number(i.quantity_g)} g${i.serving_note ? ` (${i.serving_note})` : ''}${i.kcal != null ? ` · ${Math.round(i.kcal)} kcal` : ''}${i.notes ? ` · ${i.notes}` : ''}`, left + 14, doc.y, { width: W - 14 });
        }
      }
      const tt = d.totals;
      doc.font('Helvetica-Oblique').fontSize(8.5).fillColor('#555')
        .text(`Day total: ${Math.round(tt.kcal)} kcal · protein ${tt.protein_g} g · carbohydrate ${tt.carbs_g} g · fat ${tt.fat_g} g · fibre ${tt.fibre_g} g`, left + 6);
      doc.moveDown(0.6);
    }
    if (plan.notes) { doc.font('Helvetica-Bold').fontSize(10).fillColor('#111').text('Notes', left); doc.font('Helvetica').fontSize(9).text(plan.notes, left, doc.y, { width: W }); }
    doc.moveDown(0.8);
    doc.font('Helvetica').fontSize(7.5).fillColor('#777').text('Nutrient values are estimates from food-composition tables. Follow your practitioner\'s advice.', left, doc.y, { width: W });
    doc.end();
  });
}

module.exports = { renderMealPlan };
