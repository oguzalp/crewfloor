/**
 * Removes every extension's schema (#17) before a restore. A backup from before an extension was
 * added does not know its tables, whose keys into core tables would stop the restore; a newer one
 * brings them back. Runs in the restore's transaction, so a failed restore keeps them.
 */
export const dropExtensionSchemas = String.raw`DO $$ DECLARE name text; BEGIN FOR name IN SELECT nspname FROM pg_namespace WHERE nspname LIKE 'ext\_%' LOOP EXECUTE format('DROP SCHEMA %I CASCADE', name); END LOOP; END $$;`;
