/*
  Warnings:

  - You are about to drop the `CuentaMensual` table. If the table is not empty, all the data it contains will be lost.

*/
-- DropForeignKey
ALTER TABLE "CuentaMensual" DROP CONSTRAINT "CuentaMensual_clienteId_fkey";

-- AlterTable
ALTER TABLE "Cliente" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Venta" ADD COLUMN     "cantidadCuotas" INTEGER NOT NULL DEFAULT 1;

-- DropTable
DROP TABLE "CuentaMensual";

-- CreateTable
CREATE TABLE "Cuota" (
    "id" SERIAL NOT NULL,
    "ventaId" INTEGER NOT NULL,
    "numeroCuota" INTEGER NOT NULL,
    "monto" DOUBLE PRECISION NOT NULL,
    "pagada" BOOLEAN NOT NULL DEFAULT false,
    "fechaPago" TIMESTAMP(3),

    CONSTRAINT "Cuota_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "Cuota" ADD CONSTRAINT "Cuota_ventaId_fkey" FOREIGN KEY ("ventaId") REFERENCES "Venta"("id") ON DELETE CASCADE ON UPDATE CASCADE;
