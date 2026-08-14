const express = require('express');
const router = express.Router();
const prisma = require('../prisma/client');

const addId = (obj) => ({ ...obj, _id: obj.id });

// POST /Reposicion - Reponer stock de un producto
// Body: { productoId, cantidad, precioCompra, nuevoPrecioVenta?, fechaVencimiento?, proveedorId? }
router.post('/', async (req, res) => {
  try {
    const { productoId, cantidad, precioCompra, nuevoPrecioVenta, fechaVencimiento, proveedorId } = req.body;

    if (!productoId || !cantidad || cantidad <= 0) {
      return res.status(400).json({ error: 'productoId y cantidad (>0) son requeridos' });
    }
    if (precioCompra == null || precioCompra < 0) {
      return res.status(400).json({ error: 'precioCompra es requerido' });
    }

    const producto = await prisma.producto.findUnique({ where: { id: parseInt(productoId) } });
    if (!producto) return res.status(404).json({ error: 'Producto no encontrado' });

    // Validar perecedero requiere fechaVencimiento
    if (producto.perecedero && !fechaVencimiento) {
      return res.status(400).json({ error: 'Producto perecedero requiere fechaVencimiento' });
    }

    // Soporte fraccionable
    const esFrac = producto.esFraccionable;
    const cantNum = esFrac ? parseFloat(cantidad) : parseInt(cantidad);
    const previousStock = producto.stock;
    const previousDecimal = producto.stockDecimal;

    let dataUpdate;
    let newStockInt;

    if (esFrac) {
      const prevDecimal = previousDecimal ?? previousStock;
      const nuevoDecimal = Number((prevDecimal + cantNum).toFixed(4));
      newStockInt = Math.floor(nuevoDecimal);
      dataUpdate = {
        stockDecimal: nuevoDecimal,
        stock: newStockInt,
        precioCompra: parseFloat(precioCompra),
      };
    } else {
      newStockInt = previousStock + cantNum;
      dataUpdate = {
        stock: newStockInt,
        precioCompra: parseFloat(precioCompra),
      };
    }

    // Registrar cambio de precio de compra si es diferente
    const historialOps = [];
    if (producto.precioCompra !== null && parseFloat(precioCompra) !== producto.precioCompra) {
      historialOps.push(
        prisma.historialPrecio.create({
          data: {
            productoId: parseInt(productoId),
            precioAnterior: producto.precioCompra || 0,
            precioNuevo: parseFloat(precioCompra),
            campo: 'compra',
            motivo: 'reposicion',
          },
        })
      );
    }

    // Si se solicita cambio de precio de venta
    if (nuevoPrecioVenta != null && nuevoPrecioVenta > 0) {
      dataUpdate.precio = parseFloat(nuevoPrecioVenta);
      if (parseFloat(nuevoPrecioVenta) !== producto.precio) {
        historialOps.push(
          prisma.historialPrecio.create({
            data: {
              productoId: parseInt(productoId),
              precioAnterior: producto.precio,
              precioNuevo: parseFloat(nuevoPrecioVenta),
              campo: 'venta',
              motivo: 'reposicion',
            },
          })
        );
      }
    }

    // Actualizar producto y crear movimiento en transaccion
    const [actualizado] = await prisma.$transaction([
      prisma.producto.update({
        where: { id: parseInt(productoId) },
        data: dataUpdate,
      }),
      prisma.stockMovement.create({
        data: {
          productId: parseInt(productoId),
          previousStock,
          newStock: newStockInt,
          difference: esFrac ? Math.round(cantNum) : cantNum,
          tipo: 'compra',
          precioCompra: parseFloat(precioCompra),
        },
      }),
      ...historialOps,
    ]);

    // Crear lote si es perecedero
    if (producto.perecedero && fechaVencimiento) {
      const lote = await prisma.loteProducto.create({
        data: {
          tenantId: req.tenantId || producto.tenantId || 1,
          productoId: parseInt(productoId),
          proveedorId: proveedorId ? parseInt(proveedorId) : null,
          cantidad: parseInt(cantidad),
          fechaVencimiento: new Date(fechaVencimiento),
          precioCompra: parseFloat(precioCompra),
        },
      });

      // Registrar historial de proveedor si se vinculó
      if (proveedorId) {
        await prisma.historialProveedor.create({
          data: {
            tenantId: req.tenantId || producto.tenantId || 1,
            proveedorId: parseInt(proveedorId),
            productoId: parseInt(productoId),
            loteId: lote.id,
            tipo: 'ingreso',
            cantidad: parseInt(cantidad),
          },
        });
      }
    }

    res.json(addId(actualizado));
  } catch (err) {
    console.error('Error al reponer stock:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /Reposicion/lote - Reponer stock de varios productos a la vez
// Body: { items: [{ productoId, cantidad, precioCompra, nuevoPrecioVenta?, fechaVencimiento?, proveedorId? }] }
router.post('/lote', async (req, res) => {
  try {
    const { items } = req.body;
    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Se requiere un array de items' });
    }

    const resultados = [];

    for (const item of items) {
      const { productoId, cantidad, precioCompra, nuevoPrecioVenta, fechaVencimiento, proveedorId } = item;

      const producto = await prisma.producto.findUnique({ where: { id: parseInt(productoId) } });
      if (!producto) continue;

      const esFrac = producto.esFraccionable;
      const cantNum = esFrac ? parseFloat(cantidad) : parseInt(cantidad);
      const previousStock = producto.stock;
      const previousDecimal = producto.stockDecimal;

      let dataUpdate;
      let newStockInt;

      if (esFrac) {
        const prevDecimal = previousDecimal ?? previousStock;
        const nuevoDecimal = Number((prevDecimal + cantNum).toFixed(4));
        newStockInt = Math.floor(nuevoDecimal);
        dataUpdate = {
          stockDecimal: nuevoDecimal,
          stock: newStockInt,
          precioCompra: parseFloat(precioCompra),
        };
      } else {
        newStockInt = previousStock + cantNum;
        dataUpdate = {
          stock: newStockInt,
          precioCompra: parseFloat(precioCompra),
        };
      }

      const historialOps = [];
      if (producto.precioCompra !== null && parseFloat(precioCompra) !== producto.precioCompra) {
        historialOps.push(
          prisma.historialPrecio.create({
            data: {
              productoId: parseInt(productoId),
              precioAnterior: producto.precioCompra || 0,
              precioNuevo: parseFloat(precioCompra),
              campo: 'compra',
              motivo: 'reposicion',
            },
          })
        );
      }

      if (nuevoPrecioVenta != null && nuevoPrecioVenta > 0) {
        dataUpdate.precio = parseFloat(nuevoPrecioVenta);
        if (parseFloat(nuevoPrecioVenta) !== producto.precio) {
          historialOps.push(
            prisma.historialPrecio.create({
              data: {
                productoId: parseInt(productoId),
                precioAnterior: producto.precio,
                precioNuevo: parseFloat(nuevoPrecioVenta),
                campo: 'venta',
                motivo: 'reposicion',
              },
            })
          );
        }
      }

      const [actualizado] = await prisma.$transaction([
        prisma.producto.update({
          where: { id: parseInt(productoId) },
          data: dataUpdate,
        }),
        prisma.stockMovement.create({
          data: {
            productId: parseInt(productoId),
            previousStock,
            newStock: newStockInt,
            difference: esFrac ? Math.round(cantNum) : cantNum,
            tipo: 'compra',
            precioCompra: parseFloat(precioCompra),
          },
        }),
        ...historialOps,
      ]);

      // Crear lote si producto es perecedero
      if (producto.perecedero && fechaVencimiento) {
        const lote = await prisma.loteProducto.create({
          data: {
            tenantId: req.tenantId || producto.tenantId || 1,
            productoId: parseInt(productoId),
            proveedorId: proveedorId ? parseInt(proveedorId) : null,
            cantidad: parseInt(cantidad),
            fechaVencimiento: new Date(fechaVencimiento),
            precioCompra: parseFloat(precioCompra),
          },
        });
        if (proveedorId) {
          await prisma.historialProveedor.create({
            data: {
              tenantId: req.tenantId || producto.tenantId || 1,
              proveedorId: parseInt(proveedorId),
              productoId: parseInt(productoId),
              loteId: lote.id,
              tipo: 'ingreso',
              cantidad: parseInt(cantidad),
            },
          });
        }
      }

      resultados.push(addId(actualizado));
    }

    res.json({
      mensaje: `${resultados.length} producto/s repuesto/s correctamente`,
      productos: resultados,
    });
  } catch (err) {
    console.error('Error al reponer stock en lote:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
