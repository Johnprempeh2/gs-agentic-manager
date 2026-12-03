-- GRE-2646: mark the Greatstone Test Client so CRM pipeline, report and digest
-- totals leave it out. Additive; every existing organisation stays a real one.
-- Roll back: ALTER TABLE "organisations" DROP COLUMN "is_test_client";
ALTER TABLE "organisations" ADD COLUMN "is_test_client" boolean DEFAULT false NOT NULL;
