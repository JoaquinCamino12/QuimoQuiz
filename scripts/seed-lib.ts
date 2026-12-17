/**
 * Lógica compartida para validar y preparar el banco de preguntas de `seed.json`.
 * No depende de firebase-admin: puede usarse en CI sin credenciales.
 */

import { readFileSync } from 'fs';
import { createHash } from 'crypto';

export const BATCH_LIMIT = 500;
export const COLLECTION = 'PreguntasGlobales';

export const VALID_CATEGORIES = new Set([
  'CineTV',
  'CulturaGeneral',
  'CienciaTech',
  'Musica',
  'Adivinanzas',
  'Terror',
  'Cocina',
]);

export type SeedQuestion = {
  textoPregunta: string;
  respuestaCorrecta: string;
  opcionFalsa_1: string;
  opcionFalsa_2: string;
  categoria: string;
};

export type ReadResult = {
  questions: SeedQuestion[];
  problems: string[];
  duplicates: number;
};

/** Normaliza un texto para comparar (sin acentos, minúsculas, espacios colapsados). */
export function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** ID determinista de documento a partir del texto normalizado de la pregunta. */
export function docId(question: SeedQuestion): string {
  const hash = createHash('sha256').update(normalizeText(question.textoPregunta)).digest('hex');
  return hash.slice(0, 32);
}

/** Devuelve la lista de errores de una pregunta (vacía si es válida). */
export function validateQuestion(question: unknown): string[] {
  const errors: string[] = [];
  if (!question || typeof question !== 'object' || Array.isArray(question)) {
    return ['la entrada no es un objeto'];
  }
  const q = question as Record<string, unknown>;
  const expectedKeys = ['textoPregunta', 'respuestaCorrecta', 'opcionFalsa_1', 'opcionFalsa_2', 'categoria'];
  const keys = Object.keys(q);
  const extra = keys.filter((k) => !expectedKeys.includes(k));
  const missing = expectedKeys.filter((k) => !(k in q));
  if (extra.length) errors.push(`claves inesperadas: ${extra.join(', ')}`);
  if (missing.length) errors.push(`faltan claves: ${missing.join(', ')}`);

  for (const key of expectedKeys) {
    const value = q[key];
    if (typeof value !== 'string' || !value.trim()) {
      errors.push(`"${key}" debe ser un texto no vacío`);
    }
  }

  const category = q.categoria;
  if (typeof category === 'string' && category && !VALID_CATEGORIES.has(category)) {
    errors.push(`categoría desconocida: "${category}"`);
  }

  const options = [q.respuestaCorrecta, q.opcionFalsa_1, q.opcionFalsa_2];
  if (options.every((o) => typeof o === 'string')) {
    const normalized = options.map((o) => normalizeText(o as string));
    if (new Set(normalized).size !== normalized.length) {
      errors.push('las opciones están repetidas');
    }
  }

  return errors;
}

/** Lee y valida `seed.json`. Detecta textos duplicados. No lanza si hay problemas: los reporta. */
export function readQuestions(filePath: string): ReadResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (error) {
    throw new Error(`No se pudo leer o parsear "${filePath}": ${(error as Error).message}`);
  }
  if (!Array.isArray(parsed)) {
    throw new Error('seed.json debe contener un array de preguntas.');
  }
  if (parsed.length === 0) {
    throw new Error('seed.json no contiene preguntas.');
  }

  const problems: string[] = [];
  const seenTexts = new Map<string, number>();
  let duplicates = 0;

  parsed.forEach((question, index) => {
    const errors = validateQuestion(question);
    if (errors.length) {
      problems.push(`Pregunta #${index}: ${errors.join('; ')}`);
      return;
    }
    const q = question as SeedQuestion;
    const key = normalizeText(q.textoPregunta);
    const previous = seenTexts.get(key);
    if (previous !== undefined) {
      problems.push(`Pregunta #${index}: texto duplicado (también en #${previous})`);
      duplicates++;
    } else {
      seenTexts.set(key, index);
    }
  });

  return { questions: parsed as SeedQuestion[], problems, duplicates };
}
