const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');

const prisma = new PrismaClient();

async function main() {
  console.log('🌱 Iniciando seed para versión GYM...');

  // 1. Crear o buscar Tenant Gym
  let tenant = await prisma.tenant.findFirst({
    where: { rubro: 'gym' }
  });

  if (!tenant) {
    tenant = await prisma.tenant.create({
      data: {
        nombre: 'Mi Gym',
        rubro: 'gym',
        plan: 'pro',
        colores: {
          primary: '#FF6B00',
          secondary: '#302B63',
          dark: '#CC5500',
          light: '#FFF0E6',
          contrast: '#FFFFFF'
        },
        activo: true,
        onboardingCompletado: true
      }
    });
    console.log(`✅ Tenant Gym creado con ID: ${tenant.id}`);
  } else {
    console.log(`ℹ️ Tenant Gym existente ID: ${tenant.id}`);
  }

  // 2. Crear Empleado Admin por defecto (admin@gym.com / admin123)
  const adminEmail = 'admin@gym.com';
  const existingAdmin = await prisma.empleado.findFirst({
    where: { email: adminEmail }
  });

  if (!existingAdmin) {
    const hashedPassword = await bcrypt.hash('admin123', 10);
    await prisma.empleado.create({
      data: {
        nombre: 'Admin Gym',
        email: adminEmail,
        password: hashedPassword,
        rol: 'admin',
        activo: true,
        tenantId: tenant.id
      }
    });
    console.log('✅ Usuario Administrador creado: admin@gym.com / admin123');
  } else {
    console.log('ℹ️ Usuario Administrador ya existe: admin@gym.com');
  }

  // 3. Categorías iniciales de Gym
  const categoriasData = [
    { nombre: 'Membresías y Pases' },
    { nombre: 'Clases Especiales' },
    { nombre: 'Suplementos y Bebidas' },
    { nombre: 'Indumentaria y Accesorios' }
  ];

  const categoriasCreadas = {};
  for (const cat of categoriasData) {
    let catRecord = await prisma.categoria.findFirst({
      where: { nombre: cat.nombre, tenantId: tenant.id }
    });
    if (!catRecord) {
      catRecord = await prisma.categoria.create({
        data: {
          nombre: cat.nombre,
          tenantId: tenant.id
        }
      });
      console.log(`✅ Categoría creada: ${cat.nombre}`);
    }
    categoriasCreadas[cat.nombre] = catRecord;
  }

  // 4. Artículos / Servicios de ejemplo
  const productosEjemplo = [
    {
      nombre: 'Pase Libre Mensual',
      categoria: 'Membresías y Pases',
      precio: 15000,
      precioCompra: 0,
      stock: 999,
      descripcion: 'Acceso ilimitado a sala de musculación y cardio de lunes a sábado'
    },
    {
      nombre: 'Pase 3 Días x Semana',
      categoria: 'Membresías y Pases',
      precio: 12000,
      precioCompra: 0,
      stock: 999,
      descripcion: 'Acceso a sala de musculación 3 veces por semana'
    },
    {
      nombre: 'Pase Anual Promocional',
      categoria: 'Membresías y Pases',
      precio: 140000,
      precioCompra: 0,
      stock: 999,
      descripcion: 'Membresía libre por 12 meses continuos con descuento'
    },
    {
      nombre: 'Clase Particular Personal Trainer',
      categoria: 'Clases Especiales',
      precio: 8000,
      precioCompra: 0,
      stock: 999,
      descripcion: 'Sesión de 1 hora personalizada con entrenador'
    },
    {
      nombre: 'Proteína Whey 1kg',
      categoria: 'Suplementos y Bebidas',
      precio: 28000,
      precioCompra: 19000,
      stock: 15,
      codigoBarras: '7790001001',
      descripcion: 'Suplemento proteico concentrado sabor vainilla'
    },
    {
      nombre: 'Creatina Monohidratada 300g',
      categoria: 'Suplementos y Bebidas',
      precio: 22000,
      precioCompra: 15000,
      stock: 10,
      codigoBarras: '7790001002',
      descripcion: 'Creatina micronizada 100% pura'
    },
    {
      nombre: 'Bebida Isotónica 500ml',
      categoria: 'Suplementos y Bebidas',
      precio: 2000,
      precioCompra: 1100,
      stock: 40,
      codigoBarras: '7790001003',
      descripcion: 'Hidratación rápida sabor citrus'
    },
    {
      nombre: 'Botella Shaker Deportiva',
      categoria: 'Indumentaria y Accesorios',
      precio: 7500,
      precioCompra: 4200,
      stock: 20,
      codigoBarras: '7790001004',
      descripcion: 'Shaker mezclador 700ml con rejilla batidora'
    }
  ];

  for (const prod of productosEjemplo) {
    const cat = categoriasCreadas[prod.categoria];
    if (cat) {
      const existingProd = await prisma.producto.findFirst({
        where: { nombre: prod.nombre, tenantId: tenant.id }
      });
      if (!existingProd) {
        await prisma.producto.create({
          data: {
            nombre: prod.nombre,
            categoriaId: cat.id,
            tenantId: tenant.id,
            precio: prod.precio,
            precioCompra: prod.precioCompra,
            stock: prod.stock,
            descripcion: prod.descripcion,
            codigoBarras: prod.codigoBarras || null
          }
        });
        console.log(`✅ Producto creado: ${prod.nombre}`);
      }
    }
  }

  console.log('🎉 Seed de GYM completado con éxito!');
}

main()
  .catch((e) => {
    console.error('❌ Error en seed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
