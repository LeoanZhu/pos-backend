/*
  Warnings:

  - A unique constraint covering the columns `[slug]` on the table `Restaurant` will be added. If there are existing duplicate values, this will fail.
  - Added the required column `slug` to the `Restaurant` table without a default value. This is not possible if the table is not empty.

*/
-- CreateEnum
CREATE TYPE "OrderType" AS ENUM ('dineIn', 'pickup');

-- CreateEnum
CREATE TYPE "OrderOrigin" AS ENUM ('register', 'online');

-- AlterTable
ALTER TABLE "MenuItem" ADD COLUMN     "modifierGroups" JSONB,
ADD COLUMN     "nameLocalized" TEXT;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "convenienceFee" DECIMAL(65,30) NOT NULL DEFAULT 0,
ADD COLUMN     "customerName" TEXT,
ADD COLUMN     "customerPhone" TEXT,
ADD COLUMN     "orderNumber" SERIAL NOT NULL,
ADD COLUMN     "orderType" "OrderType" NOT NULL DEFAULT 'dineIn',
ADD COLUMN     "origin" "OrderOrigin" NOT NULL DEFAULT 'register',
ADD COLUMN     "pickupTime" TIMESTAMP(3),
ADD COLUMN     "tipAmount" DECIMAL(65,30) NOT NULL DEFAULT 0,
ALTER COLUMN "tableNumber" DROP NOT NULL;

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "nameLocalizedSnapshot" TEXT,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "selectedModifiers" JSONB;

-- AlterTable
ALTER TABLE "Restaurant" ADD COLUMN     "openingHours" JSONB,
ADD COLUMN     "slug" TEXT;

-- Backfill existing restaurant(s) with a real slug value
UPDATE "Restaurant" SET "slug" = 'riverside-cafe' WHERE "slug" IS NULL;

-- Now that every row has a value, make the column required
ALTER TABLE "Restaurant" ALTER COLUMN "slug" SET NOT NULL;

-- CreateTable
CREATE TABLE "DailyClosing" (
    "id" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "cashTotal" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "cardTotal" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "onlineTotal" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "tipTotal" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "taxTotal" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "orderCount" INTEGER NOT NULL DEFAULT 0,
    "closedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "restaurantId" TEXT NOT NULL,

    CONSTRAINT "DailyClosing_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Restaurant_slug_key" ON "Restaurant"("slug");

-- AddForeignKey
ALTER TABLE "DailyClosing" ADD CONSTRAINT "DailyClosing_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
