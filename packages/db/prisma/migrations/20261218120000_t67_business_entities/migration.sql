-- D (T67): a firm can invoice under separate legal identities. Payment accounts remain on businesses.
CREATE TABLE business_entities (
  id UUID NOT NULL,
  business_id UUID NOT NULL,
  legal_name TEXT NOT NULL,
  is_default BOOLEAN NOT NULL DEFAULT false,
  archived_at TIMESTAMPTZ(3),
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ(3) NOT NULL,
  address_line1 TEXT,
  address_line2 TEXT,
  city TEXT,
  state TEXT,
  postal_code TEXT,
  country TEXT NOT NULL DEFAULT 'US',
  logo_key TEXT,
  logo_light_key TEXT,
  CONSTRAINT business_entities_pkey PRIMARY KEY (id),
  CONSTRAINT business_entities_business_id_fkey FOREIGN KEY (business_id)
    REFERENCES businesses(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT business_entities_legal_name CHECK (char_length(btrim(legal_name)) BETWEEN 1 AND 200),
  CONSTRAINT business_entities_country CHECK (char_length(country) = 2),
  CONSTRAINT business_entities_logo_keys CHECK (
    (logo_key IS NULL OR logo_key LIKE 'tenant/' || business_id::text || '/entity/' || id::text || '/%')
    AND (logo_light_key IS NULL OR logo_light_key LIKE 'tenant/' || business_id::text || '/entity/' || id::text || '/%')
  ),
  CONSTRAINT business_entities_business_id_id_key UNIQUE (business_id, id)
);

CREATE INDEX business_entities_business_id_archived_at_idx
  ON business_entities(business_id, archived_at);
CREATE UNIQUE INDEX business_entities_live_legal_name_key
  ON business_entities(business_id, lower(btrim(legal_name)))
  WHERE archived_at IS NULL;
CREATE UNIQUE INDEX business_entities_one_live_default_key
  ON business_entities(business_id)
  WHERE is_default AND archived_at IS NULL;

ALTER TABLE services ADD COLUMN entity_id UUID;
ALTER TABLE invoices ADD COLUMN entity_id UUID;
CREATE INDEX services_business_id_entity_id_idx ON services(business_id, entity_id);
CREATE INDEX invoices_business_id_entity_id_idx ON invoices(business_id, entity_id);
ALTER TABLE services ADD CONSTRAINT services_business_id_entity_id_fkey
  FOREIGN KEY (business_id, entity_id) REFERENCES business_entities(business_id, id)
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE invoices ADD CONSTRAINT invoices_business_id_entity_id_fkey
  FOREIGN KEY (business_id, entity_id) REFERENCES business_entities(business_id, id)
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- Once issued, an invoice's legal issuer is part of its immutable identity, including corrections.
CREATE FUNCTION invoices_entity_issuer_rules() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF OLD.status NOT IN ('DRAFT', 'SCHEDULED')
     AND NEW.entity_id IS DISTINCT FROM OLD.entity_id THEN
    RAISE EXCEPTION 'invoices: an issued invoice keeps its legal issuer'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION invoices_entity_issuer_rules() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION invoices_entity_issuer_rules() TO firmivra_app;
CREATE TRIGGER invoices_entity_issuer_lock
  BEFORE UPDATE ON invoices
  FOR EACH ROW EXECUTE FUNCTION invoices_entity_issuer_rules();

GRANT SELECT, INSERT, UPDATE ON business_entities TO firmivra_app;
ALTER TABLE business_entities ENABLE ROW LEVEL SECURITY;
ALTER TABLE business_entities FORCE ROW LEVEL SECURITY;
CREATE POLICY business_entities_business ON business_entities
  USING (business_id = app_current_business_id())
  WITH CHECK (business_id = app_current_business_id());
