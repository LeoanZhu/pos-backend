/*
  Warnings:

  - A unique constraint covering the columns `[ownerEmail]` on the table `Restaurant` will be added. If there are existing duplicate values, this will fail.
  - Added the required column `ownerEmail` to the `Restaurant` table without a default value. This is not possible if the table is not empty.
  - Added the required column `passwordHash` to the `Restaurant` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "Restaurant" ADD COLUMN     "ownerEmail" TEXT NOT NULL,
ADD COLUMN     "passwordHash" TEXT NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "Restaurant_ownerEmail_key" ON "Restaurant"("ownerEmail");
