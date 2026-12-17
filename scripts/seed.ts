/**
 * Carga el banco de preguntas de `seed.json` en la colección
 * `PreguntasGlobales` de Firestore.
 *
 * Uso:
 *   1. Descarga la clave de servicio del proyecto (Consola de Firebase ->
 *      Configuración del proyecto -> Cuentas de servicio -> Generar nueva
 *      clave privada) y guárdala como `scripts/service-account.json`.
 *   2. Ejecuta `npm run seed`.
 *
 * Opciones:
 *   --dry-run   Valida y muestra lo que se haría sin escribir en Firestore.
 *   --prune     Borra documentos de Firestore que no están en seed.json
 *               (por defecto solo se hacen upsert de los que sí están).
 *
 * El script valida todo el archivo antes de tocar la base de datos y escribe
 * en lotes de 500 operaciones (límite de un batch de Firestore).
 * Usa IDs deterministas (hash del texto normalizado) y `set` (upsert), por lo
 * que es idempotente: volver a ejecutarlo no duplica preguntas.
 */

import * as admin from 'firebase-admin';
import { readFileSync } from 'fs';
import { resolve } from 'path';

import {
  BATCH_LIMIT,
  COLLECTION,
  VALID_CATEGORIES,
  docId,
  readQuestions,
  type SeedQuestion,
} from './seed-lib';

const COLLECTION_PATH = resolve(process.cwd(), 'seed.json');

function parseArgs(): { dryRun: boolean; prune: boolean } {
  const args = process.argv.slice(2);
  return {
    dryRun: args.includes('--dry-run'),
    prune: args.includes('--prune'),
  };
}

async function seedDatabase(opts: { dryRun: boolean; prune: boolean }): Promise<void> {
  const { questions, problems, duplicates } = readQuestions(COLLECTION_PATH);

  if (problems.length) {
    const preview = problems.slice(0, 20).join('\n  - ');
    const rest = problems.length > 20 ? `\n  ... y ${problems.length - 20} más` : '';
    throw new Error(`seed.json tiene ${problems.length} problema(s):\n  - ${preview}${rest}`);
  }

  console.log(`Validación correcta: ${questions.length} preguntas.${duplicates ? ` (${duplicates} duplicados de texto detectados)` : ''}`);

  if (opts.dryRun) {
    console.log('Modo dry-run: no se escribirá en Firestore.');
    console.log(`Se insertarían/actualizarían ${questions.length} documentos en "${COLLECTION}".`);
    if (opts.prune) console.log('Se eliminarían documentos de Firestore no presentes en seed.json (--prune).');
    return;
  }

  const serviceAccountPath = resolve(process.cwd(), 'scripts', 'service-account.json');
  let serviceAccount: admin.ServiceAccount;
  try {
    serviceAccount = JSON.parse(readFileSync(serviceAccountPath, 'utf8')) as admin.ServiceAccount;
  } catch {
    console.error('Error: no se pudo encontrar o leer "scripts/service-account.json".');
    console.error('Consulta las instrucciones al inicio de scripts/seed.ts.');
    process.exitCode = 1;
    return;
  }

  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
  });

  const db = admin.firestore();
  const collectionRef = db.collection(COLLECTION);

  // Upsert de las preguntas de seed.json con IDs deterministas.
  let inserted = 0;
  for (let i = 0; i < questions.length; i += BATCH_LIMIT) {
    const batch = db.batch();
    for (const question of questions.slice(i, i + BATCH_LIMIT)) {
      batch.set(collectionRef.doc(docId(question)), question, { merge: true });
    }
    await batch.commit();
    inserted += Math.min(BATCH_LIMIT, questions.length - i);
    process.stdout.write(`Insertadas/actualizadas: ${inserted} / ${questions.length}\r`);
  }
  console.log(`\nSe procesaron ${inserted} documentos en "${COLLECTION}".`);

  // Opcional: borrar documentos de Firestore que ya no están en seed.json.
  if (opts.prune) {
    const seedIds = new Set(questions.map((q) => docId(q)));
    const snapshot = await collectionRef.get();
    let deleted = 0;
    for (let i = 0; i < snapshot.docs.length; i += BATCH_LIMIT) {
      const batch = db.batch();
      const toDelete = snapshot.docs.slice(i, i + BATCH_LIMIT).filter((doc) => !seedIds.has(doc.id));
      for (const doc of toDelete) batch.delete(doc.ref);
      if (toDelete.length) await batch.commit();
      deleted += toDelete.length;
      process.stdout.write(`Borrados obsoletos: ${deleted}\r`);
    }
    console.log(`\nSe borraron ${deleted} documento(s) obsoleto(s).`);
  }

  await admin.app().delete();
}

async function main(): Promise<void> {
  const opts = parseArgs();
  await seedDatabase(opts);
}

main().catch((error) => {
  console.error('\nLa carga de datos falló:', error);
  process.exitCode = 1;
});
