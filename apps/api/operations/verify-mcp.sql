-- Explicit indexes only. Report each migration separately for rollout.
WITH required(migration, kind, object_name, owner) AS (
  VALUES
    ('0033', 'trigger', 'oauth_revoke_on_disconnect', 'oauth_consent'),
    ('0033', 'table', 'oauth_access_token', 'oauth_access_token'),
    ('0033', 'table', 'oauth_client', 'oauth_client'),
    ('0033', 'table', 'oauth_client_assertion', 'oauth_client_assertion'),
    ('0033', 'table', 'oauth_client_resource', 'oauth_client_resource'),
    ('0033', 'table', 'oauth_consent', 'oauth_consent'),
    ('0033', 'table', 'oauth_refresh_token', 'oauth_refresh_token'),
    ('0033', 'table', 'oauth_resource', 'oauth_resource'),
    ('0033', 'index', 'oauth_access_token_authorization_code_id_idx', 'oauth_access_token'),
    ('0033', 'index', 'oauth_access_token_client_id_idx', 'oauth_access_token'),
    ('0033', 'index', 'oauth_access_token_refresh_id_idx', 'oauth_access_token'),
    ('0033', 'index', 'oauth_access_token_session_id_idx', 'oauth_access_token'),
    ('0033', 'index', 'oauth_access_token_user_id_idx', 'oauth_access_token'),
    ('0033', 'index', 'oauth_client_resource_client_id_idx', 'oauth_client_resource'),
    ('0033', 'index', 'oauth_client_resource_pair_idx', 'oauth_client_resource'),
    ('0033', 'index', 'oauth_client_resource_resource_id_idx', 'oauth_client_resource'),
    ('0033', 'index', 'oauth_client_user_id_idx', 'oauth_client'),
    ('0033', 'index', 'oauth_consent_account_client_idx', 'oauth_consent'),
    ('0033', 'index', 'oauth_consent_client_id_idx', 'oauth_consent'),
    ('0033', 'index', 'oauth_consent_user_id_idx', 'oauth_consent'),
    ('0033', 'index', 'oauth_refresh_token_authorization_code_id_idx', 'oauth_refresh_token'),
    ('0033', 'index', 'oauth_refresh_token_client_id_idx', 'oauth_refresh_token'),
    ('0033', 'index', 'oauth_refresh_token_session_id_idx', 'oauth_refresh_token'),
    ('0033', 'index', 'oauth_refresh_token_user_id_idx', 'oauth_refresh_token'),
    ('0034', 'trigger', 'mcp_import_bind_code', 'verification'),
    ('0034', 'trigger', 'mcp_import_check_code_before_token', 'oauth_access_token'),
    ('0034', 'trigger', 'mcp_import_invalidate_on_downgrade', 'oauth_consent'),
    ('0034', 'table', 'mcp_import_batch', 'mcp_import_batch'),
    ('0034', 'table', 'mcp_import_code_grant', 'mcp_import_code_grant'),
    ('0034', 'index', 'mcp_import_code_consent', 'mcp_import_code_grant'),
    ('0034', 'index', 'mcp_import_code_expiry', 'mcp_import_code_grant'),
    ('0034', 'index', 'mcp_import_expiry', 'mcp_import_batch'),
    ('0034', 'index', 'mcp_import_grant', 'mcp_import_batch'),
    ('0034', 'index', 'mcp_import_owner_expiry', 'mcp_import_batch')
), missing AS (
  SELECT migration, object_name
  FROM required
  WHERE NOT EXISTS (
    SELECT 1 FROM sqlite_schema s
    WHERE s.type = kind AND s.name = object_name AND s.tbl_name = owner
      AND (object_name NOT IN ('oauth_client_resource_pair_idx', 'oauth_consent_account_client_idx')
           OR upper(s.sql) LIKE 'CREATE UNIQUE INDEX %')
  )
)
SELECT
  NOT EXISTS (SELECT 1 FROM missing WHERE migration = '0033') AS oauth_ready,
  NOT EXISTS (SELECT 1 FROM missing WHERE migration = '0034') AS import_ready,
  (SELECT group_concat(object_name) FROM missing) AS missing_objects;
