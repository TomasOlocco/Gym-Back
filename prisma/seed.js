/**
 * Datos iniciales del gimnasio.
 *
 *   npm run db:seed              → admin, planes, actividades, horarios, equipos, ejercicios y una rutina base
 *   SEED_DEMO=true npm run db:seed → además, socios de ejemplo con membresías, pagos y asistencias
 *
 * Es idempotente: si ya hay datos cargados, no duplica nada.
 */
require('dotenv').config();
process.env.TZ = process.env.TZ || 'America/Argentina/Buenos_Aires';

const bcrypt = require('bcryptjs');
const prisma = require('./client');
const { hoyDB, sumarDias } = require('../lib/fechas');

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL || 'admin@gym.com';
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD || 'admin123';

async function seedBase() {
  if (!(await prisma.usuario.findUnique({ where: { email: ADMIN_EMAIL } }))) {
    await prisma.usuario.create({
      data: { nombre: 'Administrador', email: ADMIN_EMAIL, password: await bcrypt.hash(ADMIN_PASSWORD, 10), rol: 'admin' },
    });
    console.log(`✅ Admin creado: ${ADMIN_EMAIL} / ${ADMIN_PASSWORD} (cambiá la contraseña al ingresar)`);
  }

  if ((await prisma.plan.count()) === 0) {
    await prisma.plan.createMany({
      data: [
        { nombre: 'Pase libre mensual', precio: 30000, duracionDias: 30, descripcion: 'Musculación, cardio y clases sin límite' },
        { nombre: '3 veces por semana', precio: 24000, duracionDias: 30, accesosSemana: 3 },
        { nombre: '2 veces por semana', precio: 19000, duracionDias: 30, accesosSemana: 2 },
        { nombre: 'Pase libre trimestral', precio: 81000, duracionDias: 90, descripcion: '10% de descuento' },
        { nombre: 'Pase libre anual', precio: 288000, duracionDias: 365, descripcion: '20% de descuento' },
        { nombre: 'Pase diario', precio: 4000, duracionDias: 1 },
      ],
    });
    console.log('✅ Planes creados');
  }

  if ((await prisma.equipo.count()) === 0) {
    const equipos = [
      { nombre: 'Cinta de correr', tipo: 'cardio', zona: 'Cardio', cantidad: 4, frecuenciaMantDias: 60 },
      { nombre: 'Bicicleta de spinning', tipo: 'cardio', zona: 'Salón de clases', cantidad: 15, frecuenciaMantDias: 90 },
      { nombre: 'Elíptico', tipo: 'cardio', zona: 'Cardio', cantidad: 2, frecuenciaMantDias: 90 },
      { nombre: 'Rack de sentadillas', tipo: 'maquina', zona: 'Musculación', cantidad: 2 },
      { nombre: 'Prensa 45°', tipo: 'maquina', zona: 'Musculación', frecuenciaMantDias: 120 },
      { nombre: 'Polea alta / baja', tipo: 'maquina', zona: 'Musculación', cantidad: 2, frecuenciaMantDias: 90 },
      { nombre: 'Camilla de cuádriceps', tipo: 'maquina', zona: 'Musculación', frecuenciaMantDias: 120 },
      { nombre: 'Banco plano', tipo: 'maquina', zona: 'Musculación', cantidad: 3 },
      { nombre: 'Mancuernas 2 a 40 kg', tipo: 'peso_libre', zona: 'Musculación', cantidad: 20 },
      { nombre: 'Barra olímpica', tipo: 'peso_libre', zona: 'Musculación', cantidad: 4 },
      { nombre: 'Colchonetas', tipo: 'accesorio', zona: 'Salón de clases', cantidad: 25 },
    ];
    for (const e of equipos) {
      await prisma.equipo.create({
        data: { ...e, proximoMantenimiento: e.frecuenciaMantDias ? sumarDias(hoyDB(), e.frecuenciaMantDias) : null },
      });
    }
    console.log('✅ Equipamiento creado');
  }

  if ((await prisma.ejercicio.count()) === 0) {
    const equipo = async (nombre) => (await prisma.equipo.findFirst({ where: { nombre } }))?.id ?? null;
    const ejercicios = [
      ['Sentadilla con barra', 'Piernas', 'Rack de sentadillas'],
      ['Prensa 45°', 'Piernas', 'Prensa 45°'],
      ['Extensión de cuádriceps', 'Piernas', 'Camilla de cuádriceps'],
      ['Peso muerto rumano', 'Piernas', 'Barra olímpica'],
      ['Press de banca plano', 'Pecho', 'Banco plano'],
      ['Press inclinado con mancuernas', 'Pecho', 'Mancuernas 2 a 40 kg'],
      ['Jalón al pecho', 'Espalda', 'Polea alta / baja'],
      ['Remo con mancuerna', 'Espalda', 'Mancuernas 2 a 40 kg'],
      ['Press militar con mancuernas', 'Hombros', 'Mancuernas 2 a 40 kg'],
      ['Elevaciones laterales', 'Hombros', 'Mancuernas 2 a 40 kg'],
      ['Curl de bíceps', 'Brazos', 'Mancuernas 2 a 40 kg'],
      ['Tríceps en polea', 'Brazos', 'Polea alta / baja'],
      ['Plancha abdominal', 'Core', 'Colchonetas'],
      ['Crunch abdominal', 'Core', 'Colchonetas'],
      ['Cinta — trote', 'Cardio', 'Cinta de correr'],
    ];
    for (const [nombre, grupoMuscular, eq] of ejercicios) {
      await prisma.ejercicio.create({ data: { nombre, grupoMuscular, equipoId: await equipo(eq) } });
    }
    console.log('✅ Ejercicios creados');
  }

  if ((await prisma.rutina.count()) === 0) {
    const ej = async (nombre) => (await prisma.ejercicio.findFirst({ where: { nombre } })).id;
    const items = [
      [1, 'Sentadilla con barra', 4, '8-10'], [1, 'Prensa 45°', 3, '12'], [1, 'Extensión de cuádriceps', 3, '15'], [1, 'Plancha abdominal', 3, '40 seg'],
      [2, 'Press de banca plano', 4, '8-10'], [2, 'Jalón al pecho', 4, '10'], [2, 'Press militar con mancuernas', 3, '10'], [2, 'Remo con mancuerna', 3, '12'],
      [3, 'Peso muerto rumano', 4, '10'], [3, 'Curl de bíceps', 3, '12'], [3, 'Tríceps en polea', 3, '12'], [3, 'Cinta — trote', 1, '20 min'],
    ];
    const ejercicios = [];
    for (const [i, [dia, nombre, series, repeticiones]] of items.entries()) {
      ejercicios.push({ ejercicioId: await ej(nombre), dia, orden: i, series, repeticiones, descansoSeg: 90 });
    }
    await prisma.rutina.create({
      data: { nombre: 'Full body 3 días', objetivo: 'Acondicionamiento general', nivel: 'principiante', ejercicios: { create: ejercicios } },
    });
    console.log('✅ Rutina base creada');
  }

  if ((await prisma.actividad.count()) === 0) {
    const actividades = {
      Spinning: '#E8590C',
      Funcional: '#2B8A3E',
      Yoga: '#7048E8',
      Pilates: '#C2255C',
    };
    const ids = {};
    for (const [nombre, color] of Object.entries(actividades)) {
      ids[nombre] = (await prisma.actividad.create({ data: { nombre, color } })).id;
    }
    const clases = [];
    for (const dia of [1, 3, 5]) {
      clases.push({ actividadId: ids.Spinning, diaSemana: dia, horaInicio: '08:00', duracionMin: 45, cupo: 15, sala: 'Salón 1' });
      clases.push({ actividadId: ids.Funcional, diaSemana: dia, horaInicio: '19:00', duracionMin: 60, cupo: 20, sala: 'Salón 2' });
    }
    for (const dia of [2, 4]) {
      clases.push({ actividadId: ids.Yoga, diaSemana: dia, horaInicio: '09:00', duracionMin: 60, cupo: 12, sala: 'Salón 1' });
      clases.push({ actividadId: ids.Pilates, diaSemana: dia, horaInicio: '18:00', duracionMin: 60, cupo: 12, sala: 'Salón 1' });
      clases.push({ actividadId: ids.Spinning, diaSemana: dia, horaInicio: '20:00', duracionMin: 45, cupo: 15, sala: 'Salón 1' });
    }
    clases.push({ actividadId: ids.Funcional, diaSemana: 6, horaInicio: '10:00', duracionMin: 60, cupo: 20, sala: 'Salón 2' });
    await prisma.clase.createMany({ data: clases });
    console.log('✅ Actividades y horarios creados');
  }
}

async function seedDemo() {
  if ((await prisma.socio.count()) > 0) return;

  const nombres = [
    ['Lucía', 'Fernández'], ['Martín', 'Gómez'], ['Sofía', 'Rodríguez'], ['Juan', 'Pérez'], ['Valentina', 'López'],
    ['Mateo', 'Díaz'], ['Camila', 'Martínez'], ['Benjamín', 'Sosa'], ['Julieta', 'Romero'], ['Tomás', 'Álvarez'],
    ['Martina', 'Torres'], ['Santiago', 'Ruiz'], ['Agustina', 'Flores'], ['Nicolás', 'Acosta'], ['Florencia', 'Medina'],
  ];
  const planes = await prisma.plan.findMany({ where: { duracionDias: 30 } });
  const admin = await prisma.usuario.findUnique({ where: { email: ADMIN_EMAIL } });
  const hoy = hoyDB();

  for (const [i, [nombre, apellido]] of nombres.entries()) {
    const socio = await prisma.socio.create({
      data: {
        nombre,
        apellido,
        dni: String(30000000 + i * 1234567),
        telefono: `351${String(5550000 + i * 731)}`,
        fechaNacimiento: sumarDias(hoy, -(365 * (20 + i * 2) + i * 17)),
        aptoMedicoVence: i % 4 === 0 ? sumarDias(hoy, -10) : sumarDias(hoy, 200),
        createdAt: sumarDias(new Date(), -(i * 9)),
      },
    });
    // Distribuye estados: activos, por vencer y vencidos
    const offset = [-5, -20, -27, -33, -40, -2, -12, -26, -45, -8][i % 10];
    const plan = planes[i % planes.length];
    const inicio = sumarDias(hoy, offset);
    const membresia = await prisma.membresia.create({
      data: { socioId: socio.id, planId: plan.id, fechaInicio: inicio, fechaFin: sumarDias(inicio, plan.duracionDias - 1), precio: plan.precio },
    });
    const monto = i % 5 === 3 ? plan.precio / 2 : plan.precio;
    await prisma.pago.create({
      data: {
        socioId: socio.id,
        membresiaId: membresia.id,
        concepto: `Membresía ${plan.nombre}`,
        monto,
        metodo: ['efectivo', 'transferencia', 'mercadopago', 'debito'][i % 4],
        fecha: new Date(inicio.getTime() + 12 * 3600_000),
        usuarioId: admin.id,
      },
    });
    for (let d = 0; d < 14; d++) {
      if ((d + i) % 3 === 0) {
        const fecha = new Date();
        fecha.setDate(fecha.getDate() - d);
        fecha.setHours(7 + ((i * 3 + d) % 14), (i * 7) % 60, 0, 0);
        if (fecha <= new Date()) await prisma.asistencia.create({ data: { socioId: socio.id, fecha, usuarioId: admin.id } });
      }
    }
  }

  await prisma.gasto.createMany({
    data: [
      { concepto: 'Alquiler del local', categoria: 'alquiler', monto: 450000, fecha: sumarDias(hoy, -1), metodo: 'transferencia' },
      { concepto: 'Luz', categoria: 'servicios', monto: 85000, fecha: sumarDias(hoy, -3), metodo: 'transferencia' },
      { concepto: 'Productos de limpieza', categoria: 'insumos', monto: 22000, fecha: sumarDias(hoy, -6) },
    ],
  });
  console.log('✅ Datos de demostración creados');
}

async function main() {
  await seedBase();
  if (process.env.SEED_DEMO === 'true') await seedDemo();
}

main()
  .catch((e) => {
    console.error('❌ Error en el seed:', e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
