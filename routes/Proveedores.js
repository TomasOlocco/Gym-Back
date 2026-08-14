const express = require('express');
const router = express.Router();
const prisma = require('../prisma/client');

const addId = (obj) => ({ ...obj, _id: obj.id });
const tenantFilter = (req) => (req.tenantId ? { tenantId: req.tenantId } : {});

// GET /Proveedores - Listar todos los proveedores
router.get('/', async (req, res) => {
  try {
    const proveedores = await prisma.proveedor.findMany({
      where: { ...tenantFilter(req) },
      orderBy: { nombre: 'asc' },
      include: {
        productos: {
          include: {
            producto: {
              select: { id: true, nombre: true, precio: true, precioCompra: true, stock: true },
            },
          },
        },
      },
    });

    const resultado = proveedores.map((p) => ({
      ...addId(p),
      productos: p.productos.map((pp) => ({
        ...addId(pp),
        producto: pp.producto ? { ...pp.producto, _id: pp.producto.id } : null,
      })),
      cantidadProductos: p.productos.length,
    }));

    res.json(resultado);
  } catch (err) {
    console.error('Error al obtener proveedores:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /Proveedores/:id - Detalle de un proveedor
router.get('/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const proveedor = await prisma.proveedor.findUnique({
      where: { id },
      include: {
        productos: {
          include: {
            producto: {
              select: { id: true, nombre: true, precio: true, precioCompra: true, stock: true, categoriaId: true },
            },
          },
        },
      },
    });

    if (!proveedor) return res.status(404).json({ error: 'Proveedor no encontrado' });

    res.json({
      ...addId(proveedor),
      productos: proveedor.productos.map((pp) => ({
        ...addId(pp),
        producto: pp.producto ? { ...pp.producto, _id: pp.producto.id } : null,
      })),
    });
  } catch (err) {
    console.error('Error al obtener proveedor:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /Proveedores - Crear un proveedor
router.post('/', async (req, res) => {
  const { nombre, telefono, email, direccion, notas } = req.body;
  if (!nombre) return res.status(400).json({ error: 'El nombre es requerido' });

  try {
    const nuevo = await prisma.proveedor.create({
      data: {
        nombre,
        telefono: telefono || null,
        email: email || null,
        direccion: direccion || null,
        notas: notas || null,
        ...tenantFilter(req),
      },
    });
    res.status(201).json(addId(nuevo));
  } catch (err) {
    console.error('Error al crear proveedor:', err);
    res.status(500).json({ error: err.message });
  }
});

// PUT /Proveedores/:id - Actualizar un proveedor
router.put('/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const data = {};
    if (req.body.nombre !== undefined) data.nombre = req.body.nombre;
    if (req.body.telefono !== undefined) data.telefono = req.body.telefono || null;
    if (req.body.email !== undefined) data.email = req.body.email || null;
    if (req.body.direccion !== undefined) data.direccion = req.body.direccion || null;
    if (req.body.notas !== undefined) data.notas = req.body.notas || null;

    const actualizado = await prisma.proveedor.update({
      where: { id },
      data,
    });
    res.json(addId(actualizado));
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ error: 'Proveedor no encontrado' });
    res.status(500).json({ error: err.message });
  }
});

// DELETE /Proveedores/:id - Eliminar un proveedor
router.delete('/:id', async (req, res) => {
  try {
    await prisma.proveedor.delete({ where: { id: parseInt(req.params.id) } });
    res.json({ mensaje: 'Proveedor eliminado' });
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ error: 'Proveedor no encontrado' });
    res.status(500).json({ error: err.message });
  }
});

// POST /Proveedores/:id/productos - Vincular un producto a un proveedor
// Body: { productoId, precioCompra? }
router.post('/:id/productos', async (req, res) => {
  try {
    const proveedorId = parseInt(req.params.id);
    const { productoId, precioCompra } = req.body;

    if (!productoId) return res.status(400).json({ error: 'productoId es requerido' });

    const vinculo = await prisma.proveedorProducto.upsert({
      where: {
        proveedorId_productoId: {
          proveedorId,
          productoId: parseInt(productoId),
        },
      },
      update: {
        precioCompra: precioCompra ? parseFloat(precioCompra) : undefined,
        ultimaCompra: new Date(),
      },
      create: {
        proveedorId,
        productoId: parseInt(productoId),
        precioCompra: precioCompra ? parseFloat(precioCompra) : null,
        ultimaCompra: new Date(),
      },
      include: {
        producto: {
          select: { id: true, nombre: true, precio: true, stock: true },
        },
      },
    });

    res.status(201).json({
      ...addId(vinculo),
      producto: vinculo.producto ? { ...vinculo.producto, _id: vinculo.producto.id } : null,
    });
  } catch (err) {
    console.error('Error al vincular producto:', err);
    res.status(500).json({ error: err.message });
  }
});

// DELETE /Proveedores/:id/productos/:productoId - Desvincular un producto
router.delete('/:id/productos/:productoId', async (req, res) => {
  try {
    const proveedorId = parseInt(req.params.id);
    const productoId = parseInt(req.params.productoId);

    await prisma.proveedorProducto.delete({
      where: {
        proveedorId_productoId: { proveedorId, productoId },
      },
    });

    res.json({ mensaje: 'Producto desvinculado' });
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ error: 'Vínculo no encontrado' });
    res.status(500).json({ error: err.message });
  }
});

// GET /Proveedores/:id/historial — historial de ingresos por proveedor
router.get('/:id/historial', async (req, res) => {
  try {
    const proveedorId = parseInt(req.params.id);
    const historial = await prisma.historialProveedor.findMany({
      where: {
        proveedorId,
        ...(req.tenantId ? { tenantId: req.tenantId } : {}),
      },
      orderBy: { fecha: 'desc' },
      include: {
        proveedor: { select: { id: true, nombre: true } },
      },
    });

    // Enrich with product data separately to avoid missing relation
    const productoIds = [...new Set(historial.map(h => h.productoId))];
    const productos = await prisma.producto.findMany({
      where: { id: { in: productoIds } },
      select: { id: true, nombre: true },
    });
    const prodMap = {};
    productos.forEach(p => { prodMap[p.id] = p; });

    // Enrich with lote data
    const loteIds = historial.filter(h => h.loteId).map(h => h.loteId);
    const lotes = loteIds.length > 0
      ? await prisma.loteProducto.findMany({
          where: { id: { in: loteIds } },
          select: { id: true, fechaVencimiento: true, cantidad: true },
        })
      : [];
    const loteMap = {};
    lotes.forEach(l => { loteMap[l.id] = l; });

    const resultado = historial.map(h => ({
      ...h,
      _id: h.id,
      producto: prodMap[h.productoId] ? { ...prodMap[h.productoId], _id: prodMap[h.productoId].id } : null,
      lote: h.loteId && loteMap[h.loteId] ? loteMap[h.loteId] : null,
    }));

    res.json(resultado);
  } catch (err) {
    console.error('Error al obtener historial de proveedor:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
