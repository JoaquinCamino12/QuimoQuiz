/**
 * Carga el banco de preguntas de `seed.json` en Firestore usando la REST API
 * directamente, sin depender de `firebase-admin` (evita problemas con Node.js v26).
 *
 * Requisitos:
 *   1. `scripts/service-account.json` (clave privada de cuenta de servicio de Firebase).
 *   2. Ejecutar: `npm run seed:rest`
 *
 * Es idempotente: usa IDs deterministas (hash SHA-256 del texto normalizado)
 * y hace `create` (o update si ya existe). No duplica preguntas al volver a correr.
 */

import { readFileSync } from 'fs';
import { sign, constants } from 'crypto';
import { request as httpsRequest } from 'https';

import {
  VALID_CATEGORIES,
  docId,
  readQuestions,
  type SeedQuestion,
} from './seed-lib';

const PROJECT_ID = 'studio-5703333971-e616b';
const COLLECTION = 'PreguntasGlobales';
const DATABASE = '(default)';
const SCOPE = 'https://www.googleapis.com/auth/datastore';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const FIRESTORE_BASE =
  `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/${DATABASE}/documents`;

let accessToken: string | null = null;
let tokenExpiry = 0;

/** Firma un JWT con la clave privada de la cuenta de servicio y lo intercambia por un access token. */
async function getAccessToken(serviceAccount: {
  client_email: string;
  private_key: string;
}): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (accessToken && tokenExpiry > now + 60) {
    return accessToken;
  }

  const header = Buffer.from(
    JSON.stringify({ alg: 'RS256', typ: 'JWT' })
  ).toString('base64url');

  const payload = Buffer.from(
    JSON.stringify({
      iss: serviceAccount.client_email,
      scope: SCOPE,
      aud: TOKEN_URL,
      iat: now,
      exp: now + 3600,
    })
  ).toString('base64url');

  const signingInput = `${header}.${payload}`;
  const signature = sign(
    'sha256',
    Buffer.from(signingInput, 'utf8'),
    { key: serviceAccount.private_key, padding: constants.RSA_PKCS1_PADDING }
  );

  const jwt = `${signingInput}.${signature.toString('base64url')}`;

  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion: jwt,
  }).toString();

  const res = await fetchJson<{ access_token: string; expires_in: number }>(
    TOKEN_URL,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    }
  );

  accessToken = res.access_token;
  tokenExpiry = now + (res.expires_in || 3600) - 60;
  return accessToken;
}

function fetchJson<T>(
  url: string,
  opts: { method?: string; headers?: Record<string, string>; body?: string }
): Promise<T> {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(url);
    const req = httpsRequest(
      urlObj,
      {
        method: opts.method ?? 'GET',
        headers: {
          ...opts.headers,
          'Content-Length': opts.body ? Buffer.byteLength(opts.body).toString() : '0',
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          if (res.statusCode! >= 200 && res.statusCode! < 300) {
            try {
              resolve(JSON.parse(data) as T);
            } catch {
              resolve(data as unknown as T);
            }
          } else {
            reject(new Error(`HTTP ${res.statusCode} ${res.statusMessage}: ${data}`));
          }
        });
      }
    );
    req.on('error', reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

/** Sube un documento a Firestore (create si no existe, merge si existe). */
async function upsertDocument(
  token: string,
  docIdValue: string,
  question: SeedQuestion
): Promise<void> {
  const url = `${FIRESTORE_BASE}/${COLLECTION}/${docIdValue}`;
  const body = JSON.stringify({
    fields: {
      textoPregunta: { stringValue: question.textoPregunta },
      respuestaCorrecta: { stringValue: question.respuestaCorrecta },
      opcionFalsa_1: { stringValue: question.opcionFalsa_1 },
      opcionFalsa_2: { stringValue: question.opcionFalsa_2 },
      categoria: { stringValue: question.categoria },
    },
  });

  await fetchJson<unknown>(url, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body,
  });
}

async function main(): Promise<void> {
  const serviceAccountPath = 'scripts/service-account.json';
  let serviceAccount: { client_email: string; private_key: string };
  try {
    serviceAccount = JSON.parse(
      readFileSync(serviceAccountPath, 'utf8')
    ) as { client_email: string; private_key: string };
  } catch {
    console.error(
      'Error: no se pudo encontrar o leer "scripts/service-account.json".'
    );
    console.error(
      'Genera una clave privada en Consola de Firebase → Configuración del proyecto → Cuentas de servicio.'
    );
    process.exitCode = 1;
    return;
  }

  const { questions, problems, duplicates } = readQuestions('seed.json');

  if (problems.length) {
    const preview = problems.slice(0, 20).join('\n  - ');
    const rest = problems.length > 20 ? `\n  ... y ${problems.length - 20} más` : '';
    throw new Error(`seed.json tiene ${problems.length} problema(s):\n  - ${preview}${rest}`);
  }

  console.log(`Validación correcta: ${questions.length} preguntas.`);

  const token = await getAccessToken(serviceAccount);
  console.log('Token de acceso obtenido. Subiendo documentos...');

  let inserted = 0;
  let errors = 0;

  for (const question of questions) {
    try {
      const id = docId(question);
      await upsertDocument(token, id, question);
      inserted++;
      process.stdout.write(`Subidas: ${inserted} / ${questions.length}\r`);
    } catch (error) {
      errors++;
      console.error(`\nError en pregunta "${question.textoPregunta.slice(0, 50)}...": ${error}`);
    }
  }

  console.log(`\nSe procesaron ${inserted} documento(s).${errors ? ` ${errors} error(es).` : ''}`);
  if (duplicates) {
    console.warn(`Advertencia: ${duplicates} texto(s) duplicado(s) en seed.json.`);
  }
}

main().catch((error) => {
  console.error('\nLa carga de datos falló:', error);
  process.exitCode = 1;
});
