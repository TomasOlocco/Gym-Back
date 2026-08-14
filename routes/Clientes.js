const express = require('express');
const router = express.Router();
const prisma = require('../prisma/client');

const addId = (obj) => ({ ...obj, _id: obj.id });
const tenantFilter = (req) => (req.tenantId ? { tenantId: req.tenantId } : {});

// GET /Clientes - Listar clientes con resumen de deuda (paginado)
router.get('/', async (req, res) => {
  try {
    const { page = 1, limit = 30, busqueda } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);
    const take = parseInt(limit);

    const where = { ...tenantFilter(req) };
    if (busqueda && busqueda.trim()) {
      where.OR = [
        { nombre: { contains: busqueda.trim(), mode: 'insensitive' } },
        { apellido: { contains: busqueda.trim(), mode: 'insensitive' } },
        { telefono: { contains: busqueda.trim(), mode: 'insensitive' } },
      ];
    }

    const [clientes, total] = await Promise.all([
      prisma.cliente.findMany({
        where,
        orderBy: { nombre: 'asc' },
        include: {
          ventas: {
            include: {
              cuotas: true,
            },
          },
        },
        skip,
        take,
      }),
      prisma.cliente.count({ where }),
    ]);

    const resultado = clientes.map((c) => {
      // Calcular deuda total pendiente sumando cuotas no pagadas
      let totalDeuda = 0;
      let cuotasPendientes = 0;
      let cuotasPagadas = 0;

      c.ventas.forEach((v) => {
        v.cuotas.forEach((cuota) => {
          if (!cuota.pagada) {
            totalDeuda += cuota.monto;
            cuotasPendientes++;
          } else {
            cuotasPagadas++;
          }
        });
      });

      const { ventas, ...clienteData } = c;
      return {
        ...addId(clienteData),
        totalDeuda: Number(totalDeuda.toFixed(2)),
        cuotasPendientes,
        cuotasPagadas,
        cantidadVentas: ventas.length,
      };
    });

    res.json({
      clientes: resultado,
      total,
      page: parseInt(page),
      pages: Math.ceil(total / take),
    });
  } catch (err) {
    console.error('Error al obtener clientes:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /Clientes/:id - Detalle de un cliente con todas sus ventas y cuotas
router.get('/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (isNaN(id)) return res.status(400).json({ error: 'ID inválido' });
    const cliente = await prisma.cliente.findUnique({
      where: { id },
      include: {
        ventas: {
          orderBy: { fecha: 'desc' },
          include: {
            items: {
              include: {
                producto: { select: { id: true, nombre: true, descripcion: true } },
              },
            },
            cuotas: { orderBy: { numeroCuota: 'asc' } },
          },
        },
      },
    });

    if (!cliente) return res.status(404).json({ error: 'Cliente no encontrado' });

    // Calcular resumen
    let totalDeuda = 0;
    let totalPagado = 0;

    cliente.ventas.forEach((v) => {
      v.cuotas.forEach((cuota) => {
        if (!cuota.pagada) {
          totalDeuda += cuota.monto;
        } else {
          totalPagado += cuota.monto;
        }
      });
    });

    // Mapear IDs para compatibilidad con frontend
    const ventasMapeadas = cliente.ventas.map((v) => ({
      ...addId(v),
      items: v.items.map((item) => ({
        ...addId(item),
        producto: item.producto ? { ...item.producto, _id: item.producto.id } : null,
      })),
      cuotas: v.cuotas.map(addId),
    }));

    const { ventas, ...clienteData } = cliente;
    res.json({
      ...addId(clienteData),
      totalDeuda: Number(totalDeuda.toFixed(2)),
      totalPagado: Number(totalPagado.toFixed(2)),
      ventas: ventasMapeadas,
    });
  } catch (err) {
    console.error('Error al obtener cliente:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /Clientes - Crear un cliente
router.post('/', async (req, res) => {
  const { nombre, apellido, telefono } = req.body;
  if (!nombre || !nombre.trim()) {
    return res.status(400).json({ error: 'El nombre es requerido' });
  }

  try {
    const nuevo = await prisma.cliente.create({
      data: {
        nombre: nombre.trim(),
        apellido: apellido ? apellido.trim() : null,
        telefono: telefono ? telefono.trim() : null,
        ...tenantFilter(req),
      },
    });
    res.status(201).json(addId(nuevo));
  } catch (err) {
    console.error('Error al crear cliente:', err);
    res.status(400).json({ error: err.message });
  }
});

// PUT /Clientes/:id - Actualizar un cliente
router.put('/:id', async (req, res) => {
  const id = parseInt(req.params.id);
  try {
    const data = {};
    if (req.body.nombre !== undefined) data.nombre = req.body.nombre.trim();
    if (req.body.apellido !== undefined) data.apellido = req.body.apellido ? req.body.apellido.trim() : null;
    if (req.body.telefono !== undefined) data.telefono = req.body.telefono ? req.body.telefono.trim() : null;

    const actualizado = await prisma.cliente.update({ where: { id }, data });
    res.json(addId(actualizado));
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ error: 'Cliente no encontrado' });
    res.status(400).json({ error: err.message });
  }
});

// DELETE /Clientes/:id - Eliminar un cliente (cascade elimina ventas, items y cuotas)
router.delete('/:id', async (req, res) => {
  try {
    await prisma.cliente.delete({ where: { id: parseInt(req.params.id) } });
    res.json({ mensaje: 'Cliente eliminado' });
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ error: 'Cliente no encontrado' });
    res.status(500).json({ error: err.message });
  }
});

// GET /Clientes/:id/resumen-deuda - Genera un resumen de texto de la deuda para enviar por WhatsApp
router.get('/:id/resumen-deuda', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const tenantConfig = require('../tenant.config');
    const cliente = await prisma.cliente.findUnique({
      where: { id },
      include: {
        ventas: {
          include: {
            items: {
              include: {
                producto: { select: { nombre: true } },
              },
            },
            cuotas: {
              where: { pagada: false },
              orderBy: { numeroCuota: 'asc' },
            },
          },
        },
      },
    });

    if (!cliente) return res.status(404).json({ error: 'Cliente no encontrado' });

    // Filtrar solo ventas con cuotas pendientes
    const ventasConDeuda = cliente.ventas.filter((v) => v.cuotas.length > 0);

    if (ventasConDeuda.length === 0) {
      return res.json({
        cliente: `${cliente.nombre}${cliente.apellido ? ' ' + cliente.apellido : ''}`,
        telefono: cliente.telefono,
        mensaje: 'No tiene deudas pendientes.',
        totalDeuda: 0,
      });
    }

    let totalDeuda = 0;
    let lineas = [];
    lineas.push(`Hola ${cliente.nombre}! 👋`);
    lineas.push(`Te enviamos el resumen de tu cuenta pendiente en *${tenantConfig.businessName}*:`);
    lineas.push('');
    lineas.push(`--- CUENTA PENDIENTE ---`);
    lineas.push(`Cliente: ${cliente.nombre}${cliente.apellido ? ' ' + cliente.apellido : ''}`);
    lineas.push('');

    ventasConDeuda.forEach((v, idx) => {
      lineas.push(`Venta #${idx + 1} - ${new Date(v.fecha).toLocaleDateString('es-AR')}`);

      v.items.forEach((item) => {
        lineas.push(`  - ${item.producto?.nombre || 'Producto'} x${item.cantidad} = $${item.subtotal.toFixed(2)}`);
      });

      lineas.push(`  Total venta: $${v.total.toFixed(2)} (${v.cantidadCuotas} cuota/s)`);
      lineas.push(`  Cuotas pendientes:`);

      v.cuotas.forEach((cuota) => {
        lineas.push(`    Cuota ${cuota.numeroCuota}/${v.cantidadCuotas}: $${cuota.monto.toFixed(2)}`);
        totalDeuda += cuota.monto;
      });

      lineas.push('');
    });

    lineas.push(`*TOTAL ADEUDADO: $${totalDeuda.toFixed(2)}*`);
    lineas.push('');
    lineas.push(`Cualquier consulta no dudes en comunicarte con nosotros.`);
    lineas.push(`— *${tenantConfig.businessName}*`);

    res.json({
      cliente: `${cliente.nombre}${cliente.apellido ? ' ' + cliente.apellido : ''}`,
      telefono: cliente.telefono,
      mensaje: lineas.join('\n'),
      totalDeuda: Number(totalDeuda.toFixed(2)),
    });
  } catch (err) {
    console.error('Error al generar resumen:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
