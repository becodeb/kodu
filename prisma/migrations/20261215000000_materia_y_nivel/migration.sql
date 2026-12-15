-- Materia y nivel del recurso, para filtrar la galería. Opcionales: los
-- recursos viejos quedan sin clasificar y siguen apareciendo en "Todas".
ALTER TABLE "Project" ADD COLUMN "subject" TEXT;
ALTER TABLE "Project" ADD COLUMN "level" TEXT;
