'use client';

import { collection, getDocs, query, where, type Firestore } from 'firebase/firestore';
import type { Category, PreguntaGlobal, QuizQuestion } from '@/lib/definitions';
import { shuffleArray } from '@/lib/quiz';

type CacheEntry = { docs: PreguntaGlobal[]; fetchedAt: number };

const CACHE_TTL_MS = 5 * 60 * 1000;
const cache = new Map<Category, CacheEntry>();
const inFlight = new Map<Category, Promise<PreguntaGlobal[]>>();

/**
 * Loads the question pool for a category, caching it for a few minutes so a
 * quiz (or survival refills, or PvP rounds) does not re-download the whole
 * collection on every fetch.
 */
export async function loadQuestions(
  firestore: Firestore,
  category: Category
): Promise<PreguntaGlobal[]> {
  const cached = cache.get(category);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.docs;
  }

  const pending = inFlight.get(category);
  if (pending) return pending;

  const collectionRef = collection(firestore, 'PreguntasGlobales');
  const questionsQuery =
    category === 'Mix' ? collectionRef : query(collectionRef, where('categoria', '==', category));

  const promise = getDocs(questionsQuery)
    .then((snapshot) => {
      const docs = snapshot.docs.map((doc) => ({
        ...(doc.data() as Omit<PreguntaGlobal, 'id'>),
        id: doc.id,
      }));
      cache.set(category, { docs, fetchedAt: Date.now() });
      return docs;
    })
    .finally(() => {
      inFlight.delete(category);
    });

  inFlight.set(category, promise);
  return promise;
}

export function toQuizQuestion(question: PreguntaGlobal): QuizQuestion {
  return {
    id: question.id,
    questionText: question.textoPregunta,
    options: shuffleArray(
      [question.respuestaCorrecta, question.opcionFalsa_1, question.opcionFalsa_2].filter(Boolean)
    ),
    correctAnswer: question.respuestaCorrecta,
    category: question.categoria,
  };
}

export function pickQuestions(pool: PreguntaGlobal[], count: number, exclude?: Set<string>): PreguntaGlobal[] {
  const available = exclude ? pool.filter((q) => !exclude.has(q.id)) : pool;
  return shuffleArray(available).slice(0, Math.min(count, available.length));
}
