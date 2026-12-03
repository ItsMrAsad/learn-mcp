import { env } from "cloudflare:workers";
import { Client } from "pg";

// Opens one connection to Neon for the work inside `fn`, then closes it.
// A Worker can't keep a connection open between requests (it holds no state
// in memory), so each tool call connects, queries and disconnects. Step 6 puts
// Hyperdrive in front of Neon so these connections are pooled and fast.
export async function withDb<T>(fn: (db: Client) => Promise<T>): Promise<T> {
  const db = new Client({ connectionString: env.DATABASE_URL });
  // Without a listener, a dropped connection is an unhandled error that can
  // crash the request. With one, it's logged and the query itself fails.
  db.on("error", (error) => console.error("database connection error:", error.message));
  await db.connect();
  try {
    return await fn(db);
  } finally {
    await db.end().catch(() => {});
  }
}
