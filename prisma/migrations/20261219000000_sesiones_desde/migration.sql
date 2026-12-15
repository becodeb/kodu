-- Revocar sesiones: las emitidas antes de esta fecha no valen en rutas gateadas.
ALTER TABLE "User" ADD COLUMN "sessionsValidFrom" TIMESTAMP(3);
