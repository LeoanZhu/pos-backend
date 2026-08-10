-- CreateTable
CREATE TABLE "VoidedOrderRecord" (
    "id" TEXT NOT NULL,
    "orderNumber" INTEGER NOT NULL,
    "subtotal" DECIMAL(65,30) NOT NULL,
    "voidedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "restaurantId" TEXT NOT NULL,

    CONSTRAINT "VoidedOrderRecord_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "VoidedOrderRecord" ADD CONSTRAINT "VoidedOrderRecord_restaurantId_fkey" FOREIGN KEY ("restaurantId") REFERENCES "Restaurant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
