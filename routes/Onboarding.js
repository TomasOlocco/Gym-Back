const express = require('express');
const router = express.Router();
const prisma = require('../prisma/client');

// GET /Onboarding/estado/:tenantId — Estado actual del onboarding
router.get('/estado/:tenantId', async (req, res) => {
  try {
    const tenantId = parseInt(req.params.tenantId);
    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) return res.status(404).json({ error: 'Tenant no encontrado' });

    let progreso = await prisma.onboardingProgress.findFirst({ where: { tenantId } });
    if (!progreso) {
      progreso = await prisma.onboardingProgress.create({
        data: { tenantId, pasoActual: 1 },
      });
    }

    res.json({
      completado: tenant.onboardingCompletado,
      pasoActual: progreso.pasoActual,
      metadata: progreso.metadata,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener estado del onboarding' });
  }
});

// POST /Onboarding/completar-paso — Avanzar un paso del onboarding
router.post('/completar-paso', async (req, res) => {
  try {
    const { tenantId, paso, metadata } = req.body;
    if (!tenantId || !paso) {
      return res.status(400).json({ error: 'tenantId y paso son requeridos' });
    }

    const TOTAL_PASOS = 5;

    let progreso = await prisma.onboardingProgress.findFirst({
      where: { tenantId: parseInt(tenantId) },
    });

    if (!progreso) {
      progreso = await prisma.onboardingProgress.create({
        data: { tenantId: parseInt(tenantId), pasoActual: paso },
      });
    }

    const currentMeta = progreso.metadata || {};
    const mergedMeta = { ...currentMeta, ...metadata };

    if (paso >= TOTAL_PASOS) {
      // Finalizar onboarding
      await prisma.$transaction([
        prisma.onboardingProgress.update({
          where: { id: progreso.id },
          data: { pasoActual: TOTAL_PASOS, completado: true, metadata: mergedMeta },
        }),
        prisma.tenant.update({
          where: { id: parseInt(tenantId) },
          data: { onboardingCompletado: true },
        }),
      ]);
      return res.json({ completado: true, pasoActual: TOTAL_PASOS });
    }

    await prisma.onboardingProgress.update({
      where: { id: progreso.id },
      data: { pasoActual: paso + 1, metadata: mergedMeta },
    });

    res.json({ completado: false, pasoActual: paso + 1 });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al completar paso del onboarding' });
  }
});

module.exports = router;
