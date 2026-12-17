-- Dashboard Review 3 R04 (Rasel's approval of Dec 16, firmivra-team#73; dev first, snapshot
-- before). Settings > Dashboard Cards may now remove a custom card (after the firm confirms) and
-- Restore Defaults (remove all of the firm's cards, so the dashboard shows the default ones). The
-- app role had SELECT, INSERT and UPDATE only. The table's row-level security policy already keeps
-- every row to its own firm, so a delete reaches only the signed-in firm's cards. No column, no
-- data change.
GRANT DELETE ON dashboard_card_templates TO firmivra_app;
