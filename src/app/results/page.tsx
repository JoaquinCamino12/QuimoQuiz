'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Bar, BarChart, XAxis, YAxis, Tooltip } from 'recharts';
import { Award, Check, Home, Repeat, Star, X } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { QuizResults } from '@/lib/definitions';
import { cn } from '@/lib/utils';
import { ChartContainer, ChartTooltipContent } from '@/components/ui/chart';

function parseResults(raw: string | null): QuizResults | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<QuizResults>;
    if (
      typeof parsed.score !== 'number' ||
      typeof parsed.correctAnswers !== 'number' ||
      typeof parsed.wrongAnswers !== 'number' ||
      typeof parsed.totalQuestions !== 'number' ||
      typeof parsed.highestStreak !== 'number' ||
      !Array.isArray(parsed.questions) ||
      !Array.isArray(parsed.userAnswers) ||
      typeof parsed.category !== 'string' ||
      typeof parsed.mode !== 'string'
    ) {
      return null;
    }
    return parsed as QuizResults;
  } catch {
    return null;
  }
}

export default function ResultsPage() {
  const router = useRouter();
  const [results, setResults] = useState<QuizResults | null>(null);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    const parsed = parseResults(sessionStorage.getItem('quizResults'));
    if (parsed) {
      setResults(parsed);
    } else {
      router.replace('/');
    }
    setChecked(true);
  }, [router]);

  if (!results) {
    return (
      <div className="flex h-screen w-full items-center justify-center">
        {checked ? 'No hay resultados de la partida.' : 'Cargando resultados...'}
      </div>
    );
  }

  const isNewHighScore = results.isNewRecord === true;
  const highScore = results.highScore ?? results.score;

  const chartData = [
    { name: 'Resultados', correctas: results.correctAnswers, incorrectas: results.wrongAnswers },
  ];
  const chartConfig = {
    correctas: { label: 'Correctas', color: 'hsl(var(--primary))' },
    incorrectas: { label: 'Incorrectas', color: 'hsl(var(--destructive))' },
  };

  return (
    <main className="flex min-h-screen w-full flex-col items-center justify-center p-4 sm:p-6 md:p-8 bg-gradient-to-br from-background to-secondary/50">
      <Card className="w-full max-w-2xl animate-bounce-in shadow-2xl bg-card/80 backdrop-blur-sm">
        <CardHeader className="text-center p-6">
          {isNewHighScore ? (
            <div className="mx-auto mb-2 text-yellow-400"><Award className="h-16 w-16" /></div>
          ) : (
            <div className="mx-auto mb-2 text-primary"><Star className="h-16 w-16" /></div>
          )}
          <CardTitle className="text-3xl font-bold font-headline">
            {isNewHighScore ? '¡Nuevo Récord!' : '¡Juego Terminado!'}
          </CardTitle>
          <CardDescription>Aquí está tu resumen de la partida.</CardDescription>
        </CardHeader>
        <CardContent className="p-6 pt-0">
          <div className="text-center mb-6">
            <p className="text-muted-foreground">Tu puntuación</p>
            <p className="text-6xl font-bold text-primary">{results.score}</p>
            <p className="text-sm text-muted-foreground">Récord: {highScore}</p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-center mb-6">
            <div className="rounded-lg border bg-card p-4">
              <p className="text-2xl font-semibold">{results.correctAnswers}/{results.totalQuestions}</p>
              <p className="text-sm text-muted-foreground">Aciertos</p>
            </div>
            <div className="rounded-lg border bg-card p-4">
              <p className="text-2xl font-semibold">{results.wrongAnswers}</p>
              <p className="text-sm text-muted-foreground">Errores</p>
            </div>
            <div className="rounded-lg border bg-card p-4">
              <p className="text-2xl font-semibold">{results.highestStreak}</p>
              <p className="text-sm text-muted-foreground">Mejor Racha</p>
            </div>
          </div>

          <div className="mb-6">
            <ChartContainer config={chartConfig} className="mx-auto aspect-auto h-[50px] w-full">
              <BarChart accessibilityLayer data={chartData} layout="vertical" margin={{ left: 0, right: 0, top: 0, bottom: 0 }}>
                <XAxis type="number" hide />
                <YAxis type="category" dataKey="name" hide />
                <Tooltip cursor={false} content={<ChartTooltipContent hideLabel />} />
                <Bar dataKey="correctas" stackId="a" fill="var(--color-correctas)" radius={[5, 0, 0, 5]} />
                <Bar dataKey="incorrectas" stackId="a" fill="var(--color-incorrectas)" radius={[0, 5, 5, 0]} />
              </BarChart>
            </ChartContainer>
          </div>

          {results.questions.length > 0 && (
            <section className="mb-6" aria-labelledby="review-title">
              <h2 id="review-title" className="mb-3 text-lg font-semibold font-headline">
                Revisión de respuestas
              </h2>
              <ol className="space-y-3">
                {results.questions.map((question, index) => {
                  const userAnswer = results.userAnswers[index] ?? null;
                  const isCorrect = userAnswer !== null && userAnswer === question.correctAnswer;
                  const isUnanswered = userAnswer === null;
                  return (
                    <li key={`${question.id}-${index}`} className="rounded-lg border bg-card p-4">
                      <div className="flex items-start gap-3">
                        <span
                          className={cn(
                            'mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-white',
                            isCorrect ? 'bg-green-500' : 'bg-destructive'
                          )}
                          aria-hidden="true"
                        >
                          {isCorrect ? <Check className="h-4 w-4" /> : <X className="h-4 w-4" />}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="font-medium">
                            {index + 1}. {question.questionText}
                          </p>
                          <p className="mt-1 text-sm text-muted-foreground">
                            Tu respuesta:{' '}
                            <span className={cn('font-semibold', isCorrect ? 'text-green-600 dark:text-green-400' : 'text-destructive')}>
                              {isUnanswered ? 'Sin respuesta (tiempo agotado)' : userAnswer}
                            </span>
                          </p>
                          {!isCorrect && (
                            <p className="text-sm text-muted-foreground">
                              Respuesta correcta:{' '}
                              <span className="font-semibold text-green-600 dark:text-green-400">{question.correctAnswer}</span>
                            </p>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </section>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-8">
            <Button asChild variant="outline" size="lg" className="w-full h-14 text-base">
              <Link href="/">
                <Home className="mr-2 h-5 w-5" />
                Volver al Menú
              </Link>
            </Button>
            {results.wrongAnswers > 0 && (
              <Button
                size="lg"
                className="w-full h-14 text-base bg-secondary hover:bg-secondary/80 text-secondary-foreground"
                onClick={() => {
                  const wrongQuestionIds = results.questions
                    .map((q, i) => ({ q, i }))
                    .filter(({ q, i }) => {
                      const userAnswer = results.userAnswers[i] ?? null;
                      return userAnswer === null || userAnswer !== q.correctAnswer;
                    })
                    .map(({ q }) => q.id);
                  sessionStorage.setItem('retry_wrong_ids', JSON.stringify(wrongQuestionIds));
                  router.push(`/quiz?category=${encodeURIComponent(results.category)}&mode=${encodeURIComponent(results.mode)}&retryWrong=true`);
                }}
              >
                <Repeat className="mr-2 h-5 w-5" />
                Reintentar Falladas
              </Button>
            )}
            <Button asChild size="lg" className="w-full h-14 text-base bg-accent hover:bg-accent/90 text-accent-foreground">
              <Link href={`/quiz?category=${encodeURIComponent(results.category)}&mode=${encodeURIComponent(results.mode)}`}>
                <Repeat className="mr-2 h-5 w-5" />
                Reintentar
              </Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
