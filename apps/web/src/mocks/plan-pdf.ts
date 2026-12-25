/**
 * Mock mode only: a small one-page PDF of the given lines, so Preview PDF and Download PDF have a
 * real file to show and save without the API. The API draws the real one (plan-pdf.ts there).
 */
export function mockPlanPdf(lines: string[], draft: boolean, workingCopy = false): Uint8Array {
  const text = (s: string) => s.replace(/[^\x20-\x7E]/g, '?').replace(/[\\()]/g, (c) => `\\${c}`);
  const body = [
    ...(draft
      ? [
          workingCopy
            ? 'q 0.85 0.6 0.6 rg BT /F1 64 Tf 0.7071 0.7071 -0.7071 0.7071 120 200 Tm (WORKING COPY) Tj ET Q'
            : 'q 0.85 0.6 0.6 rg BT /F1 110 Tf 0.7071 0.7071 -0.7071 0.7071 170 260 Tm (DRAFT) Tj ET Q',
        ]
      : []),
    'BT /F1 12 Tf 54 730 Td 18 TL',
    ...lines.map((l) => `(${text(l)}) Tj T*`),
    'ET',
  ].join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${body.length} >>\nstream\n${body}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const at of offsets) out += `${String(at).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(out, (c) => c.charCodeAt(0));
}

/**
 * The file name the API gives a plan's PDF: its name, tax year and version (or draft, or working
 * copy for a closed plan as it stands).
 */
export function mockPlanPdfName(
  planName: string,
  taxYear: number,
  version: number | null,
  workingCopy = false,
): string {
  const name = planName.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'Tax-Plan';
  const tail = version !== null ? `v${version}` : workingCopy ? 'working-copy' : 'draft';
  return `${name}-${taxYear}-${tail}.pdf`;
}
