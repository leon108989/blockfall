import { defineConfig } from 'drizzle-kit';

// `npm run db:generate` writes a migration for any change to server/db/schema.ts.
// The server applies pending migrations itself when it starts.
export default defineConfig({
  dialect: 'sqlite',
  schema: './server/db/schema.ts',
  out: './server/db/migrations',
});
