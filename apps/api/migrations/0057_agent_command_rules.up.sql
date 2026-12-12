-- #26: Claude Code Bash rule bodies per agent ({"allow": [...], "deny": [...]}), passed as Bash(<rule>).
ALTER TABLE agents ADD COLUMN command_rules jsonb NOT NULL DEFAULT '{"allow":[],"deny":[]}';
