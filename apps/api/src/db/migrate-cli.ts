import pg from "pg";
import { migrate } from "./migrate";

const url = process.env.DATABASE_URL;
if (!url) { console.error("DATABASE_URL ausente"); process.exit(1); }
const pool = new pg.Pool({ connectionString: url });
try {
  const applied = await migrate(pool);
  console.log(applied.length ? `aplicadas: ${applied.join(", ")}` : "nada a aplicar");
} finally {
  await pool.end();
}
