'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { CheckCircle, Flame, Heart, HelpCircle, Star, Target, XCircle, InfinityIcon, Home, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { useFirestore } from '@/firebase';
import type { Category, QuizQuestion, QuizResults } from '@/lib/definitions';
import { getHighScoreKey, parseCategory, parsePlayMode, type PlayMode } from '@/lib/quiz';
import { loadQuestions, pickQuestions, toQuizQuestion } from '@/lib/questions';
import { cn } from '@/lib/utils';
import Logo from '@/components/Logo';
import { motion, AnimatePresence } from 'framer-motion';
import { soundManager } from '@/lib/sounds';

const TIMER_SIZE = 64;
const TIMER_STROKE = 8;

/** Círculo de cuenta regresiva SVG. Se vacía al pasar el tiempo. */
function TimerCircle({ timeLeft, totalTime }: { timeLeft: number; totalTime: number }) {
  const circumference = 2 * Math.PI * ((TIMER_SIZE - TIMER_STROKE) / 2);
  const offset = circumference * (1 - Math.max(0, timeLeft) / totalTime);
  const isCritical = timeLeft <= 5;
  return (
    <div className="relative flex items-center justify-center">
      <svg
        className="transform -rotate-90"
        width={TIMER_SIZE}
        height={TIMER_SIZE}
        viewBox={`0 0 ${TIMER_SIZE} ${TIMER_SIZE}`}
      >
        <circle
          cx={TIMER_SIZE / 2}
          cy={TIMER_SIZE / 2}
          r={(TIMER_SIZE - TIMER_STROKE) / 2}
          fill="none"
          stroke="muted"
          strokeWidth={TIMER_STROKE}
          className="text-muted-foreground"
        />
        <circle
          cx={TIMER_SIZE / 2}
          cy={TIMER_SIZE / 2}
          r={(TIMER_SIZE - TIMER_STROKE) / 2}
          fill="none"
          stroke={isCritical ? 'destructive' : 'primary'}
          strokeWidth={TIMER_STROKE}
          strokeLinecap="round"
          className={cn(
            'transition-all duration-1000 ease-out',
            isCritical ? 'text-destructive animate-pulse' : 'text-primary'
          )}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
        />
      </svg>
      <span
        className={`absolute text-${isCritical ? 'destructive' : 'primary'} font-bold font-headline`}
      >
        {timeLeft}
      </span>
    </div>
  );
}

const QUESTION_TIME = 15; // seconds
const POINTS_PER_CORRECT = 100;
const STREAK_BONUS = 20;
const TIME_BONUS_MULTIPLIER = 10;
const TOTAL_STRIKES = 3;
const SURVIVAL_FETCH_THRESHOLD = 5;
const SURVIVAL_BATCH_SIZE = 30;
const FIXED_QUESTIONS = 10;
const ANSWER_DELAY_MS = 2000;

export default function QuizComponent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const firestore = useFirestore();

  const category: Category = parseCategory(searchParams.get('category'));
  const mode: PlayMode = parsePlayMode(searchParams.get('mode'));
  const retryWrong = searchParams.get('retryWrong') === 'true';

  const [quizQuestions, setQuizQuestions] = useState<QuizQuestion[]>([]);
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
  const [score, setScore] = useState(0);
  const [highScore, setHighScore] = useState(0);
  const [streak, setStreak] = useState(0);
  const [highestStreak, setHighestStreak] = useState(0);
  const [strikes, setStrikes] = useState(TOTAL_STRIKES);
  const [selectedAnswer, setSelectedAnswer] = useState<string | null>(null);
  const [isAnswered, setIsAnswered] = useState(false);
  const [timeLeft, setTimeLeft] = useState(QUESTION_TIME);
  const [userAnswers, setUserAnswers] = useState<(string | null)[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isFetchingMore, setIsFetchingMore] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);

  // Refs mirror the latest values so deferred callbacks (setTimeout) never read stale state.
  const questionIndexRef = useRef(0);
  const questionsRef = useRef<QuizQuestion[]>([]);
  const userAnswersRef = useRef<(string | null)[]>([]);
  const scoreRef = useRef(0);
  const streakRef = useRef(0);
  const highestStreakRef = useRef(0);
  const strikesRef = useRef(TOTAL_STRIKES);
  const askedIdsRef = useRef<Set<string>>(new Set());
  const answeredRef = useRef(false);
  const finishedRef = useRef(false);
  const fetchingMoreRef = useRef(false);
  const advanceTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearAdvanceTimeout = useCallback(() => {
    if (advanceTimeoutRef.current) {
      clearTimeout(advanceTimeoutRef.current);
      advanceTimeoutRef.current = null;
    }
  }, []);

  useEffect(() => clearAdvanceTimeout, [clearAdvanceTimeout]);

  // Persisted high score for the selected category/mode.
  useEffect(() => {
    const stored = localStorage.getItem(getHighScoreKey(category, mode));
    setHighScore(stored ? parseInt(stored, 10) || 0 : 0);
  }, [category, mode]);

  const endGame = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    clearAdvanceTimeout();

    const finalUserAnswers = userAnswersRef.current;
    const allQuestions = questionsRef.current;
    const finalScore = scoreRef.current;
    const key = getHighScoreKey(category, mode);
    const previousHighScore = parseInt(localStorage.getItem(key) || '0', 10) || 0;
    const isNewRecord = finalScore > previousHighScore;
    if (isNewRecord) {
      localStorage.setItem(key, String(finalScore));
    }

    const answeredQuestions = allQuestions.slice(0, finalUserAnswers.length);
    const correctCount = finalUserAnswers.filter(
      (answer, i) => answer !== null && answeredQuestions[i] && answer === answeredQuestions[i].correctAnswer
    ).length;

    const results: QuizResults = {
      score: finalScore,
      correctAnswers: correctCount,
      wrongAnswers: finalUserAnswers.length - correctCount,
      totalQuestions: finalUserAnswers.length,
      questions: answeredQuestions,
      userAnswers: finalUserAnswers,
      highestStreak: highestStreakRef.current,
      mode,
      category,
      highScore: Math.max(previousHighScore, finalScore),
      isNewRecord,
    };

    sessionStorage.setItem('quizResults', JSON.stringify(results));
    router.replace('/results');
  }, [category, mode, router, clearAdvanceTimeout]);

  const advanceToNextQuestion = useCallback(() => {
    const nextIndex = questionIndexRef.current + 1;
    if (nextIndex >= questionsRef.current.length) {
      endGame();
      return;
    }
    questionIndexRef.current = nextIndex;
    answeredRef.current = false;
    setCurrentQuestionIndex(nextIndex);
    setIsAnswered(false);
    setSelectedAnswer(null);
    setTimeLeft(QUESTION_TIME);
  }, [endGame]);

  const handleAnswer = useCallback(
    (answer: string) => {
      if (answeredRef.current || finishedRef.current) return;
      const currentQuestion = questionsRef.current[questionIndexRef.current];
      if (!currentQuestion) return;

      answeredRef.current = true;
      setIsAnswered(true);
      setSelectedAnswer(answer === '' ? null : answer);
      soundManager.playClick();

      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }

      const nextAnswers = [...userAnswersRef.current, answer === '' ? null : answer];
      userAnswersRef.current = nextAnswers;
      setUserAnswers(nextAnswers);

      const isCorrect = answer !== '' && answer === currentQuestion.correctAnswer;

      if (isCorrect) {
        soundManager.playSuccess();
        const newStreak = streakRef.current + 1;
        streakRef.current = newStreak;
        const timeBonus = Math.max(0, timeLeft) * TIME_BONUS_MULTIPLIER;
        const streakBonus = newStreak * STREAK_BONUS;
        const newScore = scoreRef.current + POINTS_PER_CORRECT + timeBonus + streakBonus;
        scoreRef.current = newScore;
        setScore(newScore);
        setStreak(newStreak);
        if (newStreak > highestStreakRef.current) {
          highestStreakRef.current = newStreak;
          setHighestStreak(newStreak);
        }
      } else {
        soundManager.playError();
        streakRef.current = 0;
        setStreak(0);
        if (mode === 'survival') {
          const newStrikes = strikesRef.current - 1;
          strikesRef.current = newStrikes;
          setStrikes(newStrikes);
          if (newStrikes <= 0) {
            clearAdvanceTimeout();
            advanceTimeoutRef.current = setTimeout(endGame, ANSWER_DELAY_MS);
            return;
          }
        }
      }

      clearAdvanceTimeout();
      advanceTimeoutRef.current = setTimeout(advanceToNextQuestion, ANSWER_DELAY_MS);
    },
    [mode, timeLeft, endGame, advanceToNextQuestion, clearAdvanceTimeout]
  );

  // Initialize / reset the quiz whenever category, mode, or firestore changes.
  useEffect(() => {
    let cancelled = false;

    clearAdvanceTimeout();
    finishedRef.current = false;
    answeredRef.current = false;
    fetchingMoreRef.current = false;
    questionIndexRef.current = 0;
    questionsRef.current = [];
    userAnswersRef.current = [];
    scoreRef.current = 0;
    streakRef.current = 0;
    highestStreakRef.current = 0;
    strikesRef.current = TOTAL_STRIKES;
    askedIdsRef.current = new Set();

    setQuizQuestions([]);
    setCurrentQuestionIndex(0);
    setScore(0);
    setStreak(0);
    setHighestStreak(0);
    setStrikes(TOTAL_STRIKES);
    setSelectedAnswer(null);
    setIsAnswered(false);
    setTimeLeft(QUESTION_TIME);
    setUserAnswers([]);
    setIsFetchingMore(false);
    setLoadError(null);
    setIsLoading(true);

    const initializeQuiz = async () => {
      try {
        let pool = await loadQuestions(firestore, category);
        if (pool.length === 0 && category !== 'Mix') {
          // Category without questions: fall back to the mixed pool.
          pool = await loadQuestions(firestore, 'Mix');
        }

        // Modo "Reintentar Falladas": filtrar a solo las preguntas falladas de la partida anterior.
        if (retryWrong) {
          try {
            const raw = sessionStorage.getItem('retry_wrong_ids');
            const wrongIds = raw ? JSON.parse(raw) : [];
            if (Array.isArray(wrongIds) && wrongIds.length > 0) {
              pool = pool.filter((q) => wrongIds.includes(q.id));
            }
          } catch {
            // Ignorar parse error, usar pool completo.
          }
          sessionStorage.removeItem('retry_wrong_ids');
        }

        if (cancelled) return;

        const count = retryWrong ? pool.length : (mode === 'fixed' ? FIXED_QUESTIONS : SURVIVAL_BATCH_SIZE);
        const picked = pickQuestions(pool, count);
        if (picked.length === 0) {
          setLoadError('No hay preguntas disponibles en este momento.');
          return;
        }

        const newQuestions = picked.map(toQuizQuestion);
        questionsRef.current = newQuestions;
        setQuizQuestions(newQuestions);
        const ids = new Set(picked.map((q) => q.id));
        askedIdsRef.current = ids;
      } catch (error) {
        console.error('Error initializing quiz:', error);
        if (!cancelled) setLoadError('No se pudieron cargar las preguntas. Revisa tu conexión e inténtalo de nuevo.');
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    initializeQuiz();

    return () => {
      cancelled = true;
      clearAdvanceTimeout();
    };
  }, [category, mode, firestore, clearAdvanceTimeout, retryNonce, retryWrong]);

  // Survival mode: fetch more questions before the current batch runs out.
  useEffect(() => {
    if (mode !== 'survival' || isLoading || loadError) return;
    const remaining = quizQuestions.length - currentQuestionIndex;
    if (quizQuestions.length === 0 || remaining > SURVIVAL_FETCH_THRESHOLD) return;
    if (fetchingMoreRef.current) return;

    fetchingMoreRef.current = true;
    setIsFetchingMore(true);

    const loadMore = async () => {
      try {
        const pool = await loadQuestions(firestore, category);
        const newRaw = pickQuestions(pool, SURVIVAL_BATCH_SIZE, askedIdsRef.current);
        if (newRaw.length === 0) return;

        const formatted = newRaw.map(toQuizQuestion);
        newRaw.forEach((q) => askedIdsRef.current.add(q.id));
        questionsRef.current = [...questionsRef.current, ...formatted];
        setQuizQuestions((prev) => [...prev, ...formatted]);
      } catch (error) {
        console.error('Error fetching more questions:', error);
      } finally {
        fetchingMoreRef.current = false;
        setIsFetchingMore(false);
      }
    };

    loadMore();
  }, [currentQuestionIndex, quizQuestions.length, mode, isLoading, loadError, firestore, category]);

  // Countdown timer for the current question.
  useEffect(() => {
    if (isAnswered || isLoading || loadError || quizQuestions.length === 0) return;

    if (timeLeft <= 0) {
      handleAnswer(''); // Timeout counts as an unanswered (wrong) question
      return;
    }

    const timer = setTimeout(() => setTimeLeft((t) => t - 1), 1000);
    return () => clearTimeout(timer);
  }, [timeLeft, isAnswered, isLoading, loadError, quizQuestions.length, handleAnswer]);

  // Safety net: if we somehow run out of questions while the game is active, finish it.
  const currentQuestion = quizQuestions[currentQuestionIndex];
  useEffect(() => {
    if (!isLoading && !loadError && quizQuestions.length > 0 && !currentQuestion && !finishedRef.current) {
      endGame();
    }
  }, [isLoading, loadError, quizQuestions.length, currentQuestion, endGame]);

  if (isLoading) {
    return (
      <div className="flex h-screen w-full flex-col items-center justify-center gap-6 p-8 text-center">
        <Logo className="animate-pulse" />
        <div className="w-full max-w-md space-y-4">
          <Skeleton className="h-8 w-3/4 mx-auto" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-1/2" />
          <div className="grid grid-cols-2 gap-3">
            <Skeleton className="h-20" />
            <Skeleton className="h-20" />
            <Skeleton className="h-20" />
            <Skeleton className="h-20" />
          </div>
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="flex h-screen w-full flex-col items-center justify-center gap-4 p-6 text-center">
        <p className="text-lg text-muted-foreground">{loadError}</p>
        <div className="flex gap-3">
          <Button onClick={() => setRetryNonce((n) => n + 1)} variant="outline">
            <RefreshCw className="mr-2 h-4 w-4" />
            Reintentar conexión
          </Button>
          <Button asChild>
            <Link href="/">Volver al inicio</Link>
          </Button>
        </div>
      </div>
    );
  }

  if (!currentQuestion) {
    return (
      <div className="flex h-screen w-full items-center justify-center">
        <Logo className="animate-pulse" />
      </div>
    );
  }

  const progress =
    mode === 'fixed'
      ? ((currentQuestionIndex + 1) / quizQuestions.length) * 100
      : (Math.max(0, timeLeft) / QUESTION_TIME) * 100;

  return (
    <div className="flex flex-col h-screen bg-background p-4 sm:p-6 md:p-8 font-body">
      {/* Header */}
      <header className="flex flex-col sm:flex-row justify-between items-center gap-4 mb-4">
        <div className="flex items-center gap-4 w-full sm:w-auto">
          <Link href="/" aria-label="Volver al menú principal">
            <Button variant="ghost" size="icon" aria-label="Volver al menú principal">
              <Home className="h-6 w-6" />
            </Button>
          </Link>
          <h1 className="text-xl font-bold font-headline text-primary">{category}</h1>
          {mode === 'fixed' ? <Target className="h-6 w-6 text-foreground/70" /> : <InfinityIcon className="h-6 w-6 text-foreground/70" />}
        </div>
        <div className="flex flex-col sm:flex-row items-center gap-4 text-sm sm:text-base font-semibold w-full sm:w-auto justify-around">
          <div className="flex flex-col items-center gap-1">
            <TimerCircle timeLeft={timeLeft} totalTime={QUESTION_TIME} />
          </div>
          <div className="flex items-center gap-2" title="Puntuación más alta">
            <Star className="h-5 w-5 text-yellow-400" />
            <span>{Math.max(highScore, score)}</span>
          </div>
          <div className="flex items-center gap-2" title="Racha">
            <Flame className="h-5 w-5 text-accent" />
            <span>{streak}</span>
          </div>
          {mode === 'survival' && (
            <div className="flex items-center gap-2" title="Vidas">
              {Array.from({ length: TOTAL_STRIKES }).map((_, i) => (
                <Heart key={i} className={cn("h-5 w-5 transition-colors", i < strikes ? 'text-red-500 fill-current' : 'text-foreground/30')} />
              ))}
            </div>
          )}
        </div>
      </header>

      {/* Progress & Score */}
      <div className="mb-6">
        <div className="flex justify-between items-center mb-2 text-sm font-medium text-foreground/80">
          <span>{mode === 'fixed' ? `Pregunta ${currentQuestionIndex + 1} de ${quizQuestions.length}` : `Pregunta ${currentQuestionIndex + 1}`}</span>
        </div>
        <Progress value={progress} className="h-3" aria-label="Progreso de la pregunta" />
        <div className="text-center text-4xl font-bold font-headline text-primary mt-4">{score}</div>
      </div>

      {/* Question */}
      <main className="flex-grow flex flex-col items-center justify-center text-center overflow-hidden">
        <AnimatePresence mode="wait">
          <motion.div
            key={`${currentQuestion.id}-${currentQuestionIndex}`}
            initial={{ opacity: 0, x: 50 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -50 }}
            transition={{ duration: 0.3 }}
            className="w-full max-w-2xl"
          >
            <h2 className="text-2xl sm:text-3xl font-semibold">{currentQuestion.questionText}</h2>
          </motion.div>
        </AnimatePresence>
      </main>

      {/* Answers */}
      <footer className="mt-6 w-full max-w-2xl mx-auto">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {currentQuestion.options.map((option) => {
            const isCorrect = option === currentQuestion.correctAnswer;
            const buttonState = isAnswered
              ? isCorrect
                ? 'correct'
                : selectedAnswer === option
                  ? 'incorrect'
                  : 'disabled'
              : 'default';

            return (
              <Button
                key={option}
                onClick={() => handleAnswer(option)}
                disabled={isAnswered}
                aria-pressed={selectedAnswer === option}
                className={cn(
                  'h-auto min-h-[4rem] text-base whitespace-normal text-wrap justify-start p-4 text-left transition-all duration-300',
                  {
                    'bg-green-500 text-primary-foreground hover:bg-green-500/90': buttonState === 'correct',
                    'bg-destructive text-destructive-foreground hover:bg-destructive/90 animate-shake': buttonState === 'incorrect',
                    'bg-card/80 text-foreground/70': buttonState === 'disabled',
                    'bg-card hover:bg-secondary': buttonState === 'default',
                  }
                )}
              >
                <div className="flex items-center w-full">
                  <div className="mr-4">
                    {buttonState === 'correct' && <CheckCircle />}
                    {buttonState === 'incorrect' && <XCircle />}
                    {buttonState === 'disabled' && <HelpCircle className="opacity-50" />}
                    {buttonState === 'default' && <HelpCircle className="opacity-50" />}
                  </div>
                  <span className={cn({ 'text-primary-foreground': buttonState === 'correct', 'text-destructive-foreground': buttonState === 'incorrect' })}>{option}</span>
                </div>
              </Button>
            );
          })}
        </div>
      </footer>
    </div>
  );
}
