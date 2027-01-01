import "dotenv/config";
import { createDb } from "@genzify/db";
import { loadEnv } from "./config/env.js";
import { expireStaleReservations } from "./workers/reservation-expiry.js";

const SWEEP_INTERVAL_MS = 60_000;

/**
 * Background worker process for periodic maintenance jobs.
 * Runs separately from the stateless HTTP API so both scale independently.
 */
async function startWorker(): Promise<void> {
  const env = loadEnv();
  const dbHandle = createDb(env.DATABASE_URL, 5);
  let stopped = false;

  const sweep = async () => {
    if (stopped) return;
    try {
      const released = await expireStaleReservations(dbHandle.db);
      if (released > 0) {
        console.log(`Released ${released} expired stock reservations`);
      }
    } catch (err) {
      console.error("Reservation expiry sweep failed:", err);
    }
  };

  const timer = setInterval(() => {
    void sweep();
  }, SWEEP_INTERVAL_MS);

  const shutdown = async () => {
    stopped = true;
    clearInterval(timer);
    await dbHandle.close();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  await sweep();
  console.log("Genzify worker started");
}

startWorker().catch((err) => {
  console.error("Worker failed to start:", err);
  process.exit(1);
});
