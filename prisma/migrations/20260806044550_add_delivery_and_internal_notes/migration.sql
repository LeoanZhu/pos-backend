-- AlterEnum
ALTER TYPE "OrderType" ADD VALUE 'delivery';

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "internalNotes" TEXT;
