const express = require('express');
const router = express.Router();
const prisma = require('../prisma/client');
const { generarExcel, generarPDF } = require('../services/exportService');

const MODULOS = {
  productos: {
    query: (filtros, tenantId) =>
      prisma.producto.findMany({
        where: { ...(tenantId ? { tenantId } : {}), ...(filtros || {}) },
        include: { categoria: true },
        orderBy: { nombre: 'asc' },
      }),
    columnas: [
      { header: 'ID', key: 'id', width: 8 },
      { header: 'Nombre', key: 'nombre', width: 30 },
      { header: 'Categoría', key: 'categoria', width: 20 },
      { header: 'Precio', key: 'precio', width: 12 },
      { header: 'Costo', key: 'precioCompra', width: 12 },
      { header: 'Stock', key: 'stock', width: 10 },
    ],
    mapRow: (p) => ({
      id: p.id,
      nombre: p.nombre,
      categoria: p.categoria?.nombre || '',
      precio: p.precio,
      precioCompra: p.precioCompra || '',
      stock: p.stock,
    }),
  },
  clientes: {
    query: (filtros, tenantId) =>
      prisma.cliente.findMany({
        where: { ...(tenantId ? { tenantId } : {}), ...(filtros || {}) },
        orderBy: { nombre: 'asc' },
      }),
    columnas: [
      { header: 'ID', key: 'id', width: 8 },
      { header: 'Nombre', key: 'nombre', width: 25 },
      { header: 'Apellido', key: 'apellido', width: 25 },
      { header: 'Teléfono', key: 'telefono', width: 18 },
      { header: 'Creado', key: 'createdAt', width: 18 },
    ],
    mapRow: (c) => ({
      id: c.id,
      nombre: c.nombre,
      apellido: c.apellido || '',
      telefono: c.telefono || '',
      createdAt: c.createdAt?.toLocaleDateString('es-AR') || '',
    }),
  },
  ventas: {
    query: (filtros, tenantId) =>
      prisma.venta.findMany({
        where: { ...(tenantId ? { tenantId } : {}), ...(filtros || {}) },
        include: { cliente: true, items: { include: { producto: true } } },
        orderBy: { fecha: 'desc' },
        take: 500,
      }),
    columnas: [
      { header: 'ID', key: 'id', width: 8 },
      { header: 'Fecha', key: 'fecha', width: 18 },
      { header: 'Cliente', key: 'cliente', width: 25 },
      { header: 'Total', key: 'total', width: 12 },
      { header: 'Tipo Pago', key: 'tipoPago', width: 15 },
      { header: 'Productos', key: 'productos', width: 40 },
    ],
    mapRow: (v) => ({
      id: v.id,
      fecha: v.fecha?.toLocaleDateString('es-AR') || '',
      cliente: v.cliente ? `${v.cliente.nombre} ${v.cliente.apellido || ''}`.trim() : 'Mostrador',
      total: v.total,
      tipoPago: v.tipoPago,
      productos: v.items.map((i) => `${i.producto?.nombre || '?'} x${i.cantidad}`).join(', '),
    }),
  },
};

// POST /Export — Exportar módulo a Excel o PDF
router.post('/', async (req, res) => {
  try {
    const { modulo, formato = 'excel', filtros } = req.body;

    if (!modulo || !MODULOS[modulo]) {
      return res.status(400).json({ error: `Módulo inválido. Disponibles: ${Object.keys(MODULOS).join(', ')}` });
    }

    const config = MODULOS[modulo];
    const datos = await config.query(filtros, req.tenantId);
    const filas = datos.map(config.mapRow);

    const titulo = modulo.charAt(0).toUpperCase() + modulo.slice(1);

    if (formato === 'pdf') {
      const buffer = await generarPDF({ titulo, columnas: config.columnas, filas });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${modulo}.pdf"`);
      return res.send(buffer);
    }

    // Default: Excel
    const buffer = await generarExcel({ titulo, columnas: config.columnas, filas });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${modulo}.xlsx"`);
    res.send(Buffer.from(buffer));
  } catch (err) {
    console.error('Error en export:', err);
    res.status(500).json({ error: err.message });
  }
});

// ========================================
// POST /Export/etiquetas — Generar PDF de etiquetas
// Body: { tipo: 'tag_prenda'|'precio'|'ficha_trabajo', ids: [int], datos?: object }
// ========================================
router.post('/etiquetas', async (req, res) => {
  try {
    const { tipo, ids, datos, categoriaId } = req.body;
    const tenantId = req.tenantId;
    if (!tipo) return res.status(400).json({ error: 'Se requiere tipo de etiqueta' });

    let items = [];

    if (tipo === 'tag_prenda' || tipo === 'precio') {
      if (categoriaId) {
        // Fetch ALL products in the category (no pagination)
        items = await prisma.producto.findMany({
          where: { categoriaId: Number(categoriaId), ...(tenantId ? { tenantId } : {}) },
          include: { categoria: true, variantes: true },
          orderBy: { nombre: 'asc' },
        });
      } else {
        if (!ids || !ids.length) return res.status(400).json({ error: 'Se requieren ids de productos o categoriaId' });
        items = await prisma.producto.findMany({
          where: { id: { in: ids.map(Number) } },
          include: { categoria: true, variantes: true },
        });
      }
    } else if (tipo === 'ficha_trabajo') {
      // datos contiene la info de la orden de trabajo
      items = [datos];
    } else {
      return res.status(400).json({ error: 'Tipo de etiqueta no válido' });
    }

    const PDFDocument = require('pdfkit');
    const doc = new PDFDocument({ size: 'A4', margin: 20 });
    const chunks = [];
    doc.on('data', c => chunks.push(c));
    doc.on('end', () => {
      const pdf = Buffer.concat(chunks);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="etiquetas_${tipo}.pdf"`);
      res.send(pdf);
    });

    // Helper: draw dashed cut-line border around a label cell
    const dashedRect = (doc, x, y, w, h) => {
      doc.save().dash(4, { space: 3 }).rect(x, y, w, h).stroke('#aaa').undash().restore();
    };

    if (tipo === 'tag_prenda') {
      // Tags para ropa: nombre, talle, color, precio, código de barras
      const cols = 3, cellW = 180, cellH = 100, gap = 10;
      items.forEach((p, i) => {
        const col = i % cols;
        const posInPage = Math.floor(i / cols) % 8;
        if (i > 0 && col === 0 && posInPage === 0) doc.addPage();
        const x = 20 + col * (cellW + gap);
        const y = 20 + posInPage * (cellH + gap);
        dashedRect(doc, x, y, cellW, cellH);
        doc.fontSize(9).fillColor('black').text(p.nombre, x + 5, y + 5, { width: cellW - 10 });
        if (p.variantes?.length) {
          const v = p.variantes[0];
          const generoLabel = v.genero && v.genero !== 'unisex' ? ` · ${v.genero}` : '';
          doc.fontSize(7).fillColor('#555').text(`${v.talle || ''} / ${v.color || ''}${generoLabel}`.trim(), x + 5, y + 20, { width: cellW - 10 });
        }
        doc.fontSize(14).fillColor('black').text(`$${p.precio}`, x + 5, y + 40, { width: cellW - 10 });
        if (p.codigoBarras) doc.fontSize(7).fillColor('#888').text(p.codigoBarras, x + 5, y + 65, { width: cellW - 10 });
        if (p.categoria?.nombre) doc.fontSize(6).fillColor('#aaa').text(p.categoria.nombre, x + 5, y + cellH - 12, { width: cellW - 10 });
      });
    } else if (tipo === 'precio') {
      // Etiquetas de precio: marca/cat, nombre, descripcion, precio
      const cols = 5, cellW = 108, cellH = 52, gap = 4;
      items.forEach((p, i) => {
        const col = i % cols;
        const posInPage = Math.floor(i / cols) % 14;
        if (i > 0 && col === 0 && posInPage === 0) doc.addPage();
        const x = 8 + col * (cellW + gap);
        const y = 8 + posInPage * (cellH + gap);
        dashedRect(doc, x, y, cellW, cellH);
        const marcaLabel = p.marca || p.categoria?.nombre || '';
        if (marcaLabel) doc.fontSize(6).fillColor('#888').text(marcaLabel, x + 3, y + 3, { width: cellW - 6 });
        doc.fontSize(7).fillColor('black').text(p.nombre, x + 3, y + (marcaLabel ? 11 : 4), { width: cellW - 6 });
        if (p.descripcion) doc.fontSize(6).fillColor('#555').text(p.descripcion, x + 3, y + 21, { width: cellW - 6, height: 10, ellipsis: true });
        doc.fontSize(15).fillColor('black').text(`$${p.precio}`, x + 3, y + 30, { width: cellW - 6, align: 'center' });
      });
    } else if (tipo === 'ficha_trabajo') {
      // Ficha de trabajo para lubricentro
      const d = items[0] || {};
      doc.fontSize(16).text('Ficha de Trabajo', { align: 'center' });
      doc.moveDown();
      doc.fontSize(10);
      if (d.cliente) doc.text(`Cliente: ${d.cliente}`);
      if (d.vehiculo) doc.text(`Vehículo: ${d.vehiculo}`);
      if (d.patente) doc.text(`Patente: ${d.patente}`);
      if (d.km) doc.text(`Km: ${d.km}`);
      doc.moveDown();
      if (d.items?.length) {
        doc.text('Productos/Servicios:');
        d.items.forEach(it => {
          doc.text(`  - ${it.nombre} x${it.cantidad} = $${it.subtotal || ''}`);
        });
      }
      if (d.observaciones) { doc.moveDown(); doc.text(`Obs: ${d.observaciones}`); }
      doc.moveDown();
      doc.text(`Fecha: ${new Date().toLocaleDateString('es-AR')}`);
    }

    doc.end();
  } catch (err) {
    console.error('Error generando etiquetas:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
