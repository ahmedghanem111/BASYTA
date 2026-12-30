CREATE TYPE "CaptainApplicationStatus" AS ENUM (
  'PENDING',
  'UNDER_REVIEW',
  'APPROVED',
  'REJECTED'
);

CREATE TABLE "captain_national_identities" (
  "user_id" UUID NOT NULL,
  "national_id" VARCHAR(14) NOT NULL,
  CONSTRAINT "captain_national_identities_pkey" PRIMARY KEY ("user_id"),
  CONSTRAINT "captain_national_identities_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "captain_national_identities_national_id_key"
  ON "captain_national_identities"("national_id");

CREATE TABLE "captain_applications" (
  "user_id" UUID NOT NULL,
  "national_identity_user_id" UUID NOT NULL,
  "full_name" VARCHAR(100) NOT NULL,
  "vehicle_type" "VehicleType" NOT NULL,
  "status" "CaptainApplicationStatus" NOT NULL DEFAULT 'PENDING',
  "rejection_reason" VARCHAR(500),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "captain_applications_pkey" PRIMARY KEY ("user_id"),
  CONSTRAINT "captain_applications_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "captain_applications_national_identity_user_id_fkey"
    FOREIGN KEY ("national_identity_user_id") REFERENCES "captain_national_identities"("user_id")
    ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "captain_applications_national_identity_user_id_key"
  ON "captain_applications"("national_identity_user_id");
CREATE INDEX "captain_applications_status_created_at_idx"
  ON "captain_applications"("status", "created_at");

CREATE TABLE "captain_application_documents" (
  "id" UUID NOT NULL,
  "application_id" UUID NOT NULL,
  "doc_type" "CaptainDocType" NOT NULL,
  "storage_key" TEXT NOT NULL,
  "mime_type" VARCHAR(32) NOT NULL,
  "size_bytes" INTEGER NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "captain_application_documents_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "captain_application_documents_application_id_fkey"
    FOREIGN KEY ("application_id") REFERENCES "captain_applications"("user_id")
    ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "captain_application_documents_storage_key_key"
  ON "captain_application_documents"("storage_key");
CREATE UNIQUE INDEX "captain_application_documents_application_id_doc_type_key"
  ON "captain_application_documents"("application_id", "doc_type");

ALTER TABLE "captain_profiles"
  ADD COLUMN "national_identity_user_id" UUID;
CREATE UNIQUE INDEX "captain_profiles_national_identity_user_id_key"
  ON "captain_profiles"("national_identity_user_id");
ALTER TABLE "captain_profiles"
  ADD CONSTRAINT "captain_profiles_national_identity_user_id_fkey"
  FOREIGN KEY ("national_identity_user_id") REFERENCES "captain_national_identities"("user_id")
  ON DELETE SET NULL ON UPDATE CASCADE;
