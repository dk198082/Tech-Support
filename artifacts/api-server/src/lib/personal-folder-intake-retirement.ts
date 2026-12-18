import { getD365CrmPool } from "./d365crm-db.js";
import { GRAPH_BASE } from "./graph-client.js";
import { getDelegatedTokenState } from "./microsoft-auth.js";
import { logger } from "./logger.js";

const CONFIG_TABLE = "crm.personal_folder_intake_config";

type RetiredConfig = {
  agent_id: string;
  subscription_id: string | null;
};

/**
 * Permanently disable the retired Personal Inbox watch-folder capability.
 *
 * Historical configuration and message rows remain available for audit
 * purposes. Configurations are disabled before Graph cleanup so no new case
 * processing can occur even when a delegated token is unavailable.
 */
export async function retirePersonalFolderIntake(): Promise<void> {
  const pool = getD365CrmPool();
  if (!pool) return;

  const table = await pool.query<{ table_name: string | null }>(
    "SELECT to_regclass($1)::text AS table_name",
    [CONFIG_TABLE],
  );
  if (!table.rows[0]?.table_name) return;

  const enabled = await pool.query<RetiredConfig>(
    `WITH retiring AS (
       SELECT agent_id, subscription_id
       FROM ${CONFIG_TABLE}
       WHERE enabled = TRUE OR subscription_id IS NOT NULL
     ),
     updated AS (
       UPDATE ${CONFIG_TABLE} AS config
       SET enabled = FALSE,
           subscription_id = NULL,
           client_state = NULL,
           subscription_expires_at = NULL,
           recovery_next_link = NULL,
           last_error = NULL,
           updated_at = NOW()
       FROM retiring
       WHERE config.agent_id = retiring.agent_id
       RETURNING retiring.agent_id, retiring.subscription_id
     )
     SELECT agent_id, subscription_id FROM updated`,
  );

  let cancelledSubscriptions = 0;
  for (const config of enabled.rows) {
    if (!config.subscription_id) continue;
    try {
      const state = await getDelegatedTokenState(config.agent_id);
      if (state.status !== "valid") continue;
      const response = await fetch(
        `${GRAPH_BASE}/subscriptions/${encodeURIComponent(config.subscription_id)}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${state.token.accessToken}` },
        },
      );
      if (response.ok || response.status === 404) cancelledSubscriptions += 1;
    } catch (err) {
      logger.warn(
        { err, agentId: config.agent_id },
        "retired personal folder subscription could not be cancelled",
      );
    }
  }

  if (enabled.rowCount) {
    logger.info(
      {
        disabledConfigurations: enabled.rowCount,
        cancelledSubscriptions,
      },
      "personal folder case intake retired",
    );
  }
}