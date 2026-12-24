import { Buffer } from 'node:buffer';

/**
 * Generates a valid multi-page PDF fixture with standard Helvetica text and Info metadata
 * for offline E2E verification without external fixture binaries.
 */
export function makeFixturePdf(text: string, pageCount = 1): Buffer {
  const objects: string[] = [];
  const pageObjNums: number[] = [];

  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push('');
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  objects.push('<< /Title (Secret Source Title) /Author (Private Author) >>');

  for (let i = 0; i < pageCount; i++) {
    const contentStream = `BT /F1 18 Tf 24 340 Td (${text} ${i + 1}) Tj ET`;
    const contentObjNum = objects.length + 1;
    objects.push(
      `<< /Length ${Buffer.byteLength(contentStream, 'ascii')} >>\nstream\n${contentStream}\nendstream`,
    );
    const pageObjNum = objects.length + 1;
    pageObjNums.push(pageObjNum);
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjNum} 0 R >>`,
    );
  }

  objects[1] = `<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageCount} >>`;

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(pdf, 'ascii'));
    pdf += `${i + 1} 0 obj\n${objects[i] ?? ''}\nendobj\n`;
  }
  const xrefPos = Buffer.byteLength(pdf, 'ascii');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i] ?? 0).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
}

/**
 * Generates a valid single-page PDF with AcroForm text, checkbox, and dropdown fields
 * plus Info metadata for E2E verification of `/fill` without external binary fixtures.
 */
export function makeAcroFormFixturePdf(): Buffer {
  const contentStream = 'BT /F1 16 Tf 24 356 Td (Intake Form) Tj ET';
  const objects: string[] = [
    // 1: Catalog with AcroForm
    '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [6 0 R 7 0 R 8 0 R] /NeedAppearances true /DR << /Font << /Helv 3 0 R >> >> /DA (/Helv 12 Tf 0 g) >> >>',
    // 2: Pages
    '<< /Type /Pages /Kids [5 0 R] /Count 1 >>',
    // 3: Font
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    // 4: Info metadata (to verify strip on export)
    '<< /Title (Secret Source Title) /Author (Private Author) >>',
    // 5: Page 1 with widget annotations
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 360 420] /Resources << /Font << /F1 3 0 R >> >> /Contents 9 0 R /Annots [6 0 R 7 0 R 8 0 R] >>',
    // 6: Text field widget
    '<< /Type /Annot /Subtype /Widget /FT /Tx /T (full_name) /Rect [24 290 240 318] /P 5 0 R /DA (/Helv 12 Tf 0 g) >>',
    // 7: Checkbox widget
    '<< /Type /Annot /Subtype /Widget /FT /Btn /T (agree_terms) /Rect [24 240 44 260] /P 5 0 R /V /Off /AS /Off >>',
    // 8: Dropdown widget
    '<< /Type /Annot /Subtype /Widget /FT /Ch /Ff 131072 /T (state_code) /Opt [(CA) (NY) (TX)] /Rect [24 190 140 216] /P 5 0 R /DA (/Helv 12 Tf 0 g) >>',
    // 9: Content stream
    `<< /Length ${Buffer.byteLength(contentStream, 'ascii')} >>\nstream\n${contentStream}\nendstream`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(pdf, 'ascii'));
    pdf += `${i + 1} 0 obj\n${objects[i] ?? ''}\nendobj\n`;
  }
  const xrefPos = Buffer.byteLength(pdf, 'ascii');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i] ?? 0).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
}
