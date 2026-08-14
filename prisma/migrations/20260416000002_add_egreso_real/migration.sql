CREATE TABLE "EgresoReal" (
    "id"          SERIAL PRIMARY KEY,
    "concepto"    TEXT NOT NULL,
    "monto"       DOUBLE PRECISION NOT NULL,
    "categoria"   TEXT NOT NULL DEFAULT 'gasto_fijo',
    "metodo"      TEXT NOT NULL DEFAULT 'efectivo',
    "fecha"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "referencia"  TEXT,
    "notas"       TEXT,
    "gastoFijoId" INTEGER,
    "empleadoId"  INTEGER,
    "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
