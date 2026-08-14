const express = require('express');
const router = express.Router();
const prisma = require('../prisma/client');

const addId = (obj) => ({ ...obj, _id: obj.id });

// Helper: agrega filtro de tenant si existe
const tenantFilter = (req) => (req.tenantId ? { tenantId: req.tenantId } : {});

// GET /Productos?page=&limit=&categoriaId=&q=
router.get('/', async (req, res) => {
  try {
    const { categoriaId, q, page = 1, limit = 10 } = req.query;

    const where = { ...tenantFilter(req) };
    if (categoriaId) where.categoriaId = parseInt(categoriaId);
    if (q) {
      where.OR = [
        { nombre:      { contains: q, mode: 'insensitive' } },
        { descripcion: { contains: q, mode: 'insensitive' } },
        { codigoBarras: { equals: q } },
      ];
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const [total, productos] = await Promise.all([
      prisma.producto.count({ where }),
      prisma.producto.findMany({
        where,
        skip,
        take: parseInt(limit),
        orderBy: { nombre: 'asc' },
        include: { variantes: true, categoria: { select: { id: true, nombre: true } } },
      }),
    ]);

    res.json({
      total,
      page:  parseInt(page),
      pages: Math.ceil(total / parseInt(limit)),
      productos: productos.map(addId),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// GET /Productos/bajo-stock?page=&limit=&threshold=2&checkVariantes=false
router.get('/bajo-stock', async (req, res) => {
  try {
    const { page = 1, limit = 10, threshold = 2, checkVariantes = 'false' } = req.query;
    const thresholdNum = parseInt(threshold);
    const skip = (parseInt(page) - 1) * parseInt(limit);
    const tenantCond = tenantFilter(req);

    let where;

    if (checkVariantes === 'true') {
      // Para ropa: incluir productos cuya variante tiene stock <= threshold
      const variantesCriticas = await prisma.varianteProducto.findMany({
        where: { stock: { lte: thresholdNum }, ...(req.tenantId ? { tenantId: req.tenantId } : {}) },
        select: { productoId: true },
        distinct: ['productoId'],
      });
      const idsConVarianteBaja = variantesCriticas.map(v => v.productoId);
      where = {
        ...tenantCond,
        OR: [
          { stock: { lte: thresholdNum } },
          { id: { in: idsConVarianteBaja } },
        ],
      };
    } else {
      where = { stock: { lte: thresholdNum }, ...tenantCond };
    }

    const [total, productos] = await Promise.all([
      prisma.producto.count({ where }),
      prisma.producto.findMany({
        where,
        skip,
        take: parseInt(limit),
        orderBy: { stock: 'asc' },
        include: {
          variantes: checkVariantes === 'true'
            ? { where: { stock: { lte: thresholdNum } }, select: { id: true, talle: true, color: true, stock: true } }
            : false,
        },
      }),
    ]);

    res.json({
      total,
      page:  parseInt(page),
      pages: Math.ceil(total / parseInt(limit)),
      productos: productos.map(p => ({
        ...addId(p),
        variantesBajas: p.variantes || [],
      })),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al filtrar productos' });
  }
});

// POST /Productos - Crear un producto
router.post('/', async (req, res) => {
    const { nombre, precio, precioCompra, stock, descripcion, categoriaId, codigoBarras, perecedero, fechaVencimiento, esFraccionable, unidadMedida, stockDecimal, precioVentaUnitario } = req.body;
  if (!nombre || precio == null || stock == null || !categoriaId) {
    return res.status(400).json({ error: 'Faltan datos del producto' });
  }
  try {
    const nuevo = await prisma.producto.create({
      data: {
        nombre,
        precio: parseFloat(precio),
        precioCompra: precioCompra != null ? parseFloat(precioCompra) : null,
        stock:  parseInt(stock),
        descripcion: descripcion || null,
        codigoBarras: codigoBarras || null,
        categoriaId: parseInt(categoriaId),
        perecedero: !!perecedero,
        fechaVencimiento: fechaVencimiento ? new Date(fechaVencimiento) : null,
        esFraccionable: !!esFraccionable,
        unidadMedida: unidadMedida || null,
        stockDecimal: stockDecimal != null ? parseFloat(stockDecimal) : null,
        precioVentaUnitario: precioVentaUnitario != null ? parseFloat(precioVentaUnitario) : null,
        ...(req.tenantId ? { tenantId: req.tenantId } : {}),
      },
    });
    res.status(201).json(addId(nuevo));
  } catch (err) {
    res.status(500).json({ error: 'Error al guardar el producto' });
  }
});

// PUT /Productos/:id - Actualizar un producto (y registrar movimiento de stock si cambia)
router.put('/:id', async (req, res) => {
  const id = parseInt(req.params.id);
  try {
    const anterior = await prisma.producto.findUnique({ where: { id } });
    if (!anterior) return res.status(404).json({ error: 'Producto no encontrado' });

    const previousStock = anterior.stock;

    const data = {};
    if (req.body.nombre      !== undefined) data.nombre      = req.body.nombre;
    if (req.body.descripcion !== undefined) data.descripcion = req.body.descripcion;
    if (req.body.precio      !== undefined) data.precio      = parseFloat(req.body.precio);
    if (req.body.stock       !== undefined) data.stock       = parseInt(req.body.stock);
    if (req.body.categoriaId !== undefined) data.categoriaId = parseInt(req.body.categoriaId);
    if (req.body.codigoBarras !== undefined) data.codigoBarras = req.body.codigoBarras || null;
    if (req.body.perecedero !== undefined) data.perecedero = !!req.body.perecedero;
    if (req.body.fechaVencimiento !== undefined) data.fechaVencimiento = req.body.fechaVencimiento ? new Date(req.body.fechaVencimiento) : null;
    if (req.body.esFraccionable !== undefined) data.esFraccionable = !!req.body.esFraccionable;
    if (req.body.unidadMedida !== undefined) data.unidadMedida = req.body.unidadMedida || null;
    if (req.body.stockDecimal !== undefined) data.stockDecimal = parseFloat(req.body.stockDecimal);
    if (req.body.precioVentaUnitario !== undefined) data.precioVentaUnitario = parseFloat(req.body.precioVentaUnitario);

    // Registrar cambios de precio en historial
    const historialOps = [];
    if (data.precio !== undefined && data.precio !== anterior.precio) {
      historialOps.push(
        prisma.historialPrecio.create({
          data: {
            productoId: id,
            precioAnterior: anterior.precio,
            precioNuevo: data.precio,
            campo: 'venta',
            motivo: 'edicion_manual',
          },
        })
      );
    }
    if (req.body.precioCompra !== undefined) {
      data.precioCompra = parseFloat(req.body.precioCompra);
      if (anterior.precioCompra !== null && data.precioCompra !== anterior.precioCompra) {
        historialOps.push(
          prisma.historialPrecio.create({
            data: {
              productoId: id,
              precioAnterior: anterior.precioCompra || 0,
              precioNuevo: data.precioCompra,
              campo: 'compra',
              motivo: 'edicion_manual',
            },
          })
        );
      }
    }

    const actualizado = await prisma.producto.update({ where: { id }, data });

    // Registrar movimiento si el stock cambio
    if (data.stock !== undefined && data.stock !== previousStock) {
      const diff = data.stock - previousStock;
      const esVenta = diff < 0;
      const movData = {
        productId:     id,
        previousStock: previousStock,
        newStock:      data.stock,
        difference:    diff,
        tipo:          esVenta ? 'venta' : 'ajuste',
      };
      // Si es venta, guardar el precio de venta unitario
      if (esVenta) {
        movData.precioVenta = actualizado.precio;
      }
      await prisma.stockMovement.create({ data: movData });
    }

    // Guardar historial de precios
    if (historialOps.length > 0) {
      await prisma.$transaction(historialOps);
    }

    res.json(addId(actualizado));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// DELETE /Productos/:id - Eliminar un producto
router.delete('/:id', async (req, res) => {
  try {
    await prisma.producto.delete({ where: { id: parseInt(req.params.id) } });
    res.json({ mensaje: 'Producto eliminado' });
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ error: 'Producto no encontrado' });
    res.status(500).json({ error: err.message });
  }
});

// POST /Productos/:id/merma - Registrar pérdida/merma de stock (productos vencidos, dañados, etc.)
// Body: { cantidad, motivo? }
router.post('/:id/merma', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const { cantidad, motivo } = req.body;

    if (!cantidad || cantidad <= 0) {
      return res.status(400).json({ error: 'La cantidad debe ser mayor a 0' });
    }

    const producto = await prisma.producto.findUnique({ where: { id } });
    if (!producto) return res.status(404).json({ error: 'Producto no encontrado' });

    if (cantidad > producto.stock) {
      return res.status(400).json({ error: 'La cantidad supera el stock disponible' });
    }

    const previousStock = producto.stock;
    const newStock = previousStock - parseInt(cantidad);
    const perdida = (producto.precioCompra || producto.precio) * parseInt(cantidad);

    const [actualizado] = await prisma.$transaction([
      prisma.producto.update({
        where: { id },
        data: { stock: newStock },
      }),
      prisma.stockMovement.create({
        data: {
          productId: id,
          previousStock,
          newStock,
          difference: -parseInt(cantidad),
          tipo: 'merma',
          precioCompra: producto.precioCompra || null,
        },
      }),
    ]);

    res.json({
      ...addId(actualizado),
      merma: {
        cantidad: parseInt(cantidad),
        perdida,
        motivo: motivo || 'Producto vencido/dañado',
      },
    });
  } catch (err) {
    console.error('Error al registrar merma:', err);
    res.status(500).json({ error: 'Error al registrar merma' });
  }
});

// =====================
// Variantes de Producto (Rubro Ropa)
// =====================

// GET /Productos/:id/variantes
router.get('/:id/variantes', async (req, res) => {
  try {
    const productoId = parseInt(req.params.id);
    const variantes = await prisma.varianteProducto.findMany({
      where: { productoId },
      orderBy: [{ talle: 'asc' }, { color: 'asc' }],
    });
    res.json(variantes);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener variantes' });
  }
});

// POST /Productos/:id/variantes — crear variante
router.post('/:id/variantes', async (req, res) => {
  try {
    const productoId = parseInt(req.params.id);
    const { talle, color, genero, stock, codigoBarras } = req.body;

    if (!talle || !color) {
      return res.status(400).json({ error: 'Talle y color son requeridos' });
    }

    const variante = await prisma.varianteProducto.create({
      data: {
        productoId,
        talle,
        color,
        genero: genero || 'unisex',
        stock: parseInt(stock) || 0,
        codigoBarras: codigoBarras || null,
      },
    });

    // Registrar en historial SKU
    if (variante.stock > 0) {
      await prisma.historialSKU.create({
        data: {
          varianteId: variante.id,
          tipo: 'ingreso',
          cantidad: variante.stock,
          notas: 'Stock inicial',
          ...(req.tenantId ? { tenantId: req.tenantId } : {}),
        },
      });
    }

    res.status(201).json(variante);
  } catch (err) {
    if (err.code === 'P2002') return res.status(409).json({ error: 'Código de barras duplicado' });
    console.error(err);
    res.status(500).json({ error: 'Error al crear variante' });
  }
});

// PUT /Productos/:id/variantes/:varianteId — editar variante
router.put('/:id/variantes/:varianteId', async (req, res) => {
  try {
    const varianteId = parseInt(req.params.varianteId);
    const { talle, color, genero, stock, codigoBarras } = req.body;

    const anterior = await prisma.varianteProducto.findUnique({ where: { id: varianteId } });
    if (!anterior) return res.status(404).json({ error: 'Variante no encontrada' });

    const data = {};
    if (talle !== undefined) data.talle = talle;
    if (color !== undefined) data.color = color;
    if (genero !== undefined) data.genero = genero;
    if (codigoBarras !== undefined) data.codigoBarras = codigoBarras || null;
    if (stock !== undefined) data.stock = parseInt(stock);

    const actualizada = await prisma.varianteProducto.update({
      where: { id: varianteId },
      data,
    });

    // Registrar ajuste de stock en historial
    if (stock !== undefined && parseInt(stock) !== anterior.stock) {
      await prisma.historialSKU.create({
        data: {
          varianteId,
          tipo: 'ajuste',
          cantidad: parseInt(stock) - anterior.stock,
          notas: `Ajuste manual: ${anterior.stock} → ${stock}`,
          ...(req.tenantId ? { tenantId: req.tenantId } : {}),
        },
      });
    }

    res.json(actualizada);
  } catch (err) {
    if (err.code === 'P2002') return res.status(409).json({ error: 'Código de barras duplicado' });
    console.error(err);
    res.status(500).json({ error: 'Error al actualizar variante' });
  }
});

// DELETE /Productos/:id/variantes/:varianteId
router.delete('/:id/variantes/:varianteId', async (req, res) => {
  try {
    await prisma.varianteProducto.delete({
      where: { id: parseInt(req.params.varianteId) },
    });
    res.json({ ok: true });
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ error: 'Variante no encontrada' });
    console.error(err);
    res.status(500).json({ error: 'Error al eliminar variante' });
  }
});

// GET /Productos/:id/variantes/:varianteId/historial — historial completo del SKU
router.get('/:id/variantes/:varianteId/historial', async (req, res) => {
  try {
    const varianteId = parseInt(req.params.varianteId);
    const historial = await prisma.historialSKU.findMany({
      where: { varianteId },
      orderBy: { fecha: 'desc' },
    });
    res.json(historial);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener historial' });
  }
});

module.exports = router;
