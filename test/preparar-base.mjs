// Crea desde cero la base de pruebas "diverty_test" en el PostgreSQL local (datos DB_* del .env)
// y la carga con el seed del proyecto. La usan las pruebas de la API (test/api.test.mjs).
// Nunca toca la base de producción: se niega a correr si DATABASE_URL está definida.
import 'dotenv/config';
import pg from 'pg';
import { execFileSync } from 'child_process';

export const BASE_PRUEBAS = 'diverty_test';

if (process.env.DATABASE_URL) {
  console.error('DATABASE_URL está definida: las pruebas sólo corren contra el PostgreSQL local.');
  process.exit(1);
}

const admin = new pg.Client({
  user: process.env.DB_USER, password: process.env.DB_PASSWORD,
  host: process.env.DB_HOST, port: process.env.DB_PORT, database: 'postgres'
});
await admin.connect();
await admin.query(`DROP DATABASE IF EXISTS ${BASE_PRUEBAS} WITH (FORCE)`);
await admin.query(`CREATE DATABASE ${BASE_PRUEBAS}`);
await admin.end();

const entorno = { ...process.env, DB_DATABASE: BASE_PRUEBAS };
for (const script of ['src/seed.mjs', 'src/seed.usuarios.mjs', 'src/seed.sistema.mjs']) {
  execFileSync(process.execPath, [script], { env: entorno, stdio: 'ignore' });
}
console.log(`Base de pruebas "${BASE_PRUEBAS}" lista.`);
