/**
 * Back up / restore restaurants + menus.
 *   npm run menu:export [-- file]   (default seed/restaurants.json)
 *   npm run menu:import [-- file]
 * Uses DB_PATH (default ./data/lunch.db).
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { openDb } from "../db.js";
import { exportMenus, importMenus, menuFileSchema } from "../menu-io.js";

const [cmd, file = "seed/restaurants.json"] = process.argv.slice(2);
const dbPath = process.env.DB_PATH ?? "./data/lunch.db";

if (cmd === "export") {
  const db = openDb(dbPath);
  const data = exportMenus(db);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
  const items = data.restaurants.reduce((s, r) => s + r.menu.length, 0);
  console.log(`Exported ${data.restaurants.length} restaurants / ${items} dishes from ${dbPath} → ${file}`);
} else if (cmd === "import") {
  const data = menuFileSchema.parse(JSON.parse(readFileSync(file, "utf8")));
  const db = openDb(dbPath);
  const stats = importMenus(db, data);
  console.log(`Imported ${file} → ${dbPath}:`, stats);
} else {
  console.error("Usage: menu.ts export|import [file]");
  process.exit(1);
}
