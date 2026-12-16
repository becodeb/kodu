-- Cuenta borrada por el docente: la fila queda anónima (ver User.deletedAt).
ALTER TABLE "User" ADD COLUMN "deletedAt" TIMESTAMP(3);
