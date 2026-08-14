-- CreateTable
CREATE TABLE "PagoRecibido" (
    "id" SERIAL NOT NULL,
    "clienteId" INTEGER NOT NULL,
    "monto" DOUBLE PRECISION NOT NULL,
    "mercadopagoId" TEXT NOT NULL,
    "estado" TEXT NOT NULL,
    "cuotasPagadas" INTEGER NOT NULL DEFAULT 0,
    "detalle" TEXT,
    "leido" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PagoRecibido_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PagoRecibido_mercadopagoId_key" ON "PagoRecibido"("mercadopagoId");

-- AddForeignKey
ALTER TABLE "PagoRecibido" ADD CONSTRAINT "PagoRecibido_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES "Cliente"("id") ON DELETE CASCADE ON UPDATE CASCADE;
