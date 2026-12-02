CREATE TABLE "DocumentPdf" (
    "documentId" TEXT NOT NULL,
    "bytes" BYTEA NOT NULL,
    "sha256" TEXT NOT NULL,
    "bankingSha256" TEXT,
    CONSTRAINT "DocumentPdf_pkey" PRIMARY KEY ("documentId"),
    CONSTRAINT "DocumentPdf_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
