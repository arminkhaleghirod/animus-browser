// Stand-in for the web build's core (app/src-tauri/target/web/pkg) in every other build, which
// never loads it. vite.config.ts maps "@lore-web" here unless the target is web.
const missing = () => {
  throw new Error("The archive core is part of the web build only (pnpm build:web).");
};
export default async function init() {
  missing();
}
export const lore_begin = missing;
export const lore_write = missing;
export const lore_open = missing;
export const user_open = missing;
export const user_export = missing;
export const dispatch_json = missing;
export const mcp_json = missing;
