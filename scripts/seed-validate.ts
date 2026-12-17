/**
 * Valida `seed.json` sin necesidad de credenciales de Firebase.
 * Útil en CI y localmente antes de publicar.
 *
 * Uso:
 *   npx tsx scripts/seed-validate.ts
 *
 * Sale con código 1 si hay problemas.
 */

import { readQuestions } from './seed-lib';

const filePath = 'seed.json';

async function main(): Promise<void> {
  const { questions, problems, duplicates } = readQuestions(filePath);

  if (problems.length) {
    const preview = problems.slice(0, 20).join('\n  - ');
    const rest = problems.length > 20 ? `\n  ... y ${problems.length - 20} más` : '';
    console.error(`seed.json tiene ${problems.length} problema(s):\n  - ${preview}${rest}`);
    process.exitCode = 1;
    return;
  }

  console.log(`Validación correcta: ${questions.length} preguntas.`);
  if (duplicates) {
    console.warn(`Advertencia: ${duplicates} texto(s) duplicado(s) detectado(s).`);
  } else {
    console.log('Sin textos duplicados.');
  }
}

main().catch((error) => {
  console.error('Error al validar seed.json:', error);
  process.exitCode = 1;
});
