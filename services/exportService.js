const ExcelJS = require('exceljs');

/**
 * Genera buffer Excel a partir de datos tabulares.
 * @param {Object} opts
 * @param {string} opts.titulo  - Nombre de la hoja
 * @param {Array}  opts.columnas - [{ header, key, width? }]
 * @param {Array}  opts.filas    - [{ key1: val, key2: val, ... }]
 * @returns {Promise<Buffer>}
 */
async function generarExcel({ titulo, columnas, filas }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Omnicode';
  wb.created = new Date();

  const ws = wb.addWorksheet(titulo || 'Datos');

  ws.columns = columnas.map((c) => ({
    header: c.header,
    key: c.key,
    width: c.width || 18,
  }));

  // Estilo header
  ws.getRow(1).font = { bold: true };
  ws.getRow(1).fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFE0E0E0' },
  };

  filas.forEach((f) => ws.addRow(f));

  return wb.xlsx.writeBuffer();
}

/**
 * Genera un PDF simple en formato tabla usando pdfkit.
 * Si pdfkit no está instalado, lanza un error descriptivo.
 * @param {Object} opts
 * @param {string} opts.titulo
 * @param {Array}  opts.columnas - [{ header, key }]
 * @param {Array}  opts.filas
 * @returns {Promise<Buffer>}
 */
async function generarPDF({ titulo, columnas, filas }) {
  let PDFDocument;
  try {
    PDFDocument = require('pdfkit');
  } catch {
    throw new Error('pdfkit no está instalado. Ejecutar: npm install pdfkit');
  }

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 40, size: 'A4', layout: 'landscape' });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // Título
    doc.fontSize(16).text(titulo || 'Reporte', { align: 'center' });
    doc.moveDown();
    doc.fontSize(8).text(`Generado: ${new Date().toLocaleString('es-AR')}`, { align: 'right' });
    doc.moveDown();

    // Headers
    const colWidth = (doc.page.width - 80) / columnas.length;
    let x = 40;
    doc.fontSize(9).font('Helvetica-Bold');
    columnas.forEach((col) => {
      doc.text(col.header, x, doc.y, { width: colWidth, continued: false });
      x += colWidth;
    });
    doc.moveDown(0.5);

    // Filas
    doc.font('Helvetica').fontSize(8);
    filas.forEach((fila) => {
      const y = doc.y;
      if (y > doc.page.height - 60) {
        doc.addPage();
      }
      x = 40;
      columnas.forEach((col) => {
        const val = fila[col.key] != null ? String(fila[col.key]) : '';
        doc.text(val, x, doc.y, { width: colWidth, continued: false });
        x += colWidth;
      });
    });

    doc.end();
  });
}

module.exports = { generarExcel, generarPDF };
