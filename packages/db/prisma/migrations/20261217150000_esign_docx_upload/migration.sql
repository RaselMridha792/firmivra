-- Firm Sign takes Word (.docx) files (owner's approval of Dec 17: dev first, snapshot taken
-- before). The API has accepted .docx since Review 2 (ESIGN_UPLOAD_TYPES), but the database still
-- allowed only PDF, JPG and PNG, so starting a .docx upload failed. A request's file keeps the
-- type it was uploaded with: the stored object and its esign_documents row stay .docx, and it is
-- converted to PDF only when pages are read or the packet is composed. So the two checks a
-- request's upload writes through take the Word type as well; every type allowed before stays.
-- A signer's attachments (esign_attachments, and pending uploads of kind ATTACHMENT) are
-- unchanged. Widening a check never makes an existing row invalid.

ALTER TABLE esign_pending_uploads DROP CONSTRAINT esign_pending_uploads_values;
ALTER TABLE esign_pending_uploads ADD CONSTRAINT esign_pending_uploads_values
  CHECK (esign_hex64(token_hash) AND esign_hex64(sha256) AND esign_text_ok(file_name, 255)
         AND (content_type IN ('application/pdf', 'image/jpeg', 'image/png')
              OR (kind = 'DOCUMENT' AND content_type
                  = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'))
         AND size_bytes BETWEEN 1 AND 104857600
         AND (CASE kind
              WHEN 'DOCUMENT' THEN user_id IS NOT NULL AND recipient_id IS NULL AND field_id IS NULL
                AND esign_key_ok(s3_key, business_id, request_id, '')
              ELSE user_id IS NULL AND recipient_id IS NOT NULL AND field_id IS NOT NULL
                AND esign_key_ok(s3_key, business_id, request_id, 'attachments/') END));

ALTER TABLE esign_documents DROP CONSTRAINT esign_documents_values;
ALTER TABLE esign_documents ADD CONSTRAINT esign_documents_values
  CHECK (position BETWEEN 0 AND 99 AND esign_text_ok(file_name, 255)
         AND content_type IN ('application/pdf', 'image/jpeg', 'image/png',
                              'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
         AND size_bytes BETWEEN 1 AND 104857600 AND page_count BETWEEN 1 AND 100
         AND jsonb_typeof(page_sizes) = 'array' AND jsonb_array_length(page_sizes) = page_count
         AND esign_key_ok(s3_key, business_id, request_id, '') AND esign_hex64(sha256)
         AND (scan_status = 'PENDING') = (scanned_at IS NULL));
