const { PrismaClient } = require('@prisma/client');

// Singleton: reutilizar la misma instancia en toda la app
const prisma = new PrismaClient();

module.exports = prisma;
