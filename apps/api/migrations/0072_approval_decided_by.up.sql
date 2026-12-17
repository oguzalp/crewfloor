-- #13: who allowed or refused an approval; null for automatic refusals and rows decided before this column.
ALTER TABLE approvals ADD COLUMN decided_by uuid REFERENCES users(id) ON DELETE SET NULL;
