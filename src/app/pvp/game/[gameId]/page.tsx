'use client';

import { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { FirebaseError } from 'firebase/app';
import { doc, onSnapshot, runTransaction, type UpdateData } from 'firebase/firestore';
import { useFirebase } from '@/firebase';
import type { PvPGame, PvPGameRound, PvPPlayer } from '@/lib/definitions';
import { loadQuestions, pickQuestions, toQuizQuestion } from '@/lib/questions';
import Logo from '@/components/Logo';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { CheckCircle, HelpCircle, LogOut, User, XCircle, Shield, Loader, Copy, Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { useToast } from '@/hooks/use-toast';

const QUESTION_TIME = 15;
const ROUNDS_PER_PVP = 5;
const QUESTIONS_PER_ROUND = 3;
const TOTAL_QUESTIONS = ROUNDS_PER_PVP * QUESTIONS_PER_ROUND;
const BOTH_ANSWERED_DELAY = 2000; // ms
/** Extra time allowed after the round clock runs out before an answer is rejected server-side by the host. */
const ANSWER_GRACE_MS = 1500;
const SYNC_RETRY_DELAY = 1500;

function errorMessage(error: unknown): string {
  if (error instanceof FirebaseError) {
    if (error.code === 'permission-denied') return 'No tienes permisos para esta acción.';
    if (error.code === 'unavailable') return 'Sin conexión con el servidor. Inténtalo de nuevo.';
  }
  if (error instanceof Error) return error.message;
  return 'Error inesperado. Inténtalo de nuevo.';
}

/** Rounds key used in `answers` for a given round/question position. */
function answerKey(round: number, questionIndex: number): string {
  return `${round}_${questionIndex}`;
}

export default function PvPGamePage() {
  const router = useRouter();
  const params = useParams();
  const { firestore, user, isReady } = useFirebase();
  const { toast } = useToast();

  const rawGameId = params?.gameId;
  const gameId = Array.isArray(rawGameId) ? rawGameId[0] : rawGameId;

  const [game, setGame] = useState<PvPGame | null>(null);
  const [selectedAnswer, setSelectedAnswer] = useState<string | null>(null);
  const [timeLeft, setTimeLeft] = useState(QUESTION_TIME);
  const [isStartingGame, setIsStartingGame] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  const [copied, setCopied] = useState(false);

  const roomIdRef = useRef<HTMLSpanElement>(null);
  const timeoutAnswerSentRef = useRef<string | null>(null);
  const redirectingRef = useRef(false);
  const resolvingKeyRef = useRef<string | null>(null);
  const [flowRetry, setFlowRetry] = useState(0);

  const gameRef = useMemo(() => {
    if (!firestore || !gameId) return null;
    return doc(firestore, 'pvpGames', gameId);
  }, [firestore, gameId]);

  const me = useMemo(() => (game && user ? game.players[user.uid] : null), [game, user]);
  const opponent = useMemo(() => {
    if (!game || !user) return null;
    const opponentId = game.playerIds.find((id) => id !== user.uid);
    return opponentId ? game.players[opponentId] : null;
  }, [game, user]);

  const isHost = useMemo(() => !!game && !!user && game.playerIds[0] === user.uid, [game, user]);

  const currentRoundData = useMemo(
    () => (game && game.currentRound > 0 ? game.rounds[game.currentRound - 1] ?? null : null),
    [game]
  );
  const currentQuestion = useMemo(
    () => (game && currentRoundData ? currentRoundData.questions[game.currentQuestionIndex] ?? null : null),
    [game, currentRoundData]
  );

  const currentAnswerKey = useMemo(
    () => (game ? answerKey(game.currentRound, game.currentQuestionIndex) : ''),
    [game]
  );

  const answersForCurrentQuestion = useMemo(() => {
    if (!game || !currentQuestion || !currentAnswerKey) return {};
    return game.answers?.[currentAnswerKey] || {};
  }, [game, currentQuestion, currentAnswerKey]);

  const iHaveAnswered = useMemo(
    () => !!(user?.uid && answersForCurrentQuestion[user.uid]),
    [user, answersForCurrentQuestion]
  );
  const myAnswerIsCorrect = useMemo(() => {
    if (!user?.uid || !iHaveAnswered || !currentQuestion) return null;
    return answersForCurrentQuestion[user.uid].answer === currentQuestion.correctAnswer;
  }, [user, iHaveAnswered, currentQuestion, answersForCurrentQuestion]);

  const hasTwoPlayers = !!game && game.playerIds.length === 2;
  const bothAnswered = useMemo(
    () => hasTwoPlayers && !!game && game.playerIds.every((id) => !!answersForCurrentQuestion[id]),
    [game, answersForCurrentQuestion, hasTwoPlayers]
  );
  const showResults = useMemo(
    () => !!currentQuestion && (bothAnswered || timeLeft <= 0),
    [currentQuestion, bothAnswered, timeLeft]
  );

  // The host answers for the local player like anyone else; timeout answers are
  // filled for both players atomically by the round resolution below.

  const handleStartGame = useCallback(async () => {
    if (!firestore || !gameRef || !isHost || !user) return;
    setIsStartingGame(true);

    try {
      const pvpCategory = game?.category ?? 'Mix';
      let pool = await loadQuestions(firestore, pvpCategory);
      if (pool.length < TOTAL_QUESTIONS) {
        // Si la categoría seleccionada no tiene suficientes, se cae al pool Mixto.
        const mixPool = await loadQuestions(firestore, 'Mix');
        if (mixPool.length < TOTAL_QUESTIONS) {
          throw new Error(`No hay suficientes preguntas (${mixPool.length}/${TOTAL_QUESTIONS}).`);
        }
        pool = mixPool;
      }
      const selected = pickQuestions(pool, TOTAL_QUESTIONS);
      const quizQuestions = selected.map(toQuizQuestion);

      const rounds: PvPGameRound[] = Array.from({ length: ROUNDS_PER_PVP }, (_, i) => ({
        roundNumber: i + 1,
        category: pool.length >= TOTAL_QUESTIONS ? pvpCategory : 'Mix',
        questions: quizQuestions.slice(i * QUESTIONS_PER_ROUND, (i + 1) * QUESTIONS_PER_ROUND),
      }));

      const startedAt = Date.now();
      await runTransaction(firestore, async (transaction) => {
        const freshDoc = await transaction.get(gameRef);
        if (!freshDoc.exists()) throw new Error('La sala ya no existe.');
        const fresh = { id: freshDoc.id, ...freshDoc.data() } as PvPGame;
        if (fresh.playerIds[0] !== user.uid) throw new Error('Solo el anfitrión puede iniciar la partida.');
        if (fresh.status !== 'waiting') throw new Error('La partida ya está en curso.');
        if (fresh.playerIds.length !== 2 || !fresh.players[fresh.playerIds[1]]) {
          throw new Error('Se necesita un oponente para empezar.');
        }

        const players: Record<string, PvPPlayer> = {};
        fresh.playerIds.forEach((id) => {
          const p = fresh.players[id];
          if (!p) throw new Error('Faltan datos de un jugador.');
          players[id] = { ...p, id, name: p.name, correctAnswers: 0, isReady: true };
        });

        transaction.update(gameRef, {
          status: 'ongoing',
          currentRound: 1,
          currentQuestionIndex: 0,
          rounds,
          answers: {},
          players,
          questionStartTime: startedAt,
        });
      });
    } catch (error) {
      console.error('Error starting game:', error);
      toast({ title: 'Error', description: errorMessage(error), variant: 'destructive' });
    } finally {
      setIsStartingGame(false);
    }
  }, [firestore, gameRef, game?.category, isHost, user, toast]);

  const handleAnswer = useCallback(
    async (answer: string) => {
      if (!firestore || !gameRef || !user || !game || !currentQuestion) return;
      const key = answerKey(game.currentRound, game.currentQuestionIndex);
      if (answersForCurrentQuestion[user.uid]) return;

      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }

      try {
        await runTransaction(firestore, async (transaction) => {
          const freshDoc = await transaction.get(gameRef);
          if (!freshDoc.exists()) throw new Error('La partida ya no existe.');
          const fresh = { id: freshDoc.id, ...freshDoc.data() } as PvPGame;
          if (fresh.status !== 'ongoing') throw new Error('La partida ha terminado.');
          if (!fresh.playerIds.includes(user.uid)) throw new Error('Ya no formas parte de esta partida.');
          if (fresh.currentRound !== game.currentRound || fresh.currentQuestionIndex !== game.currentQuestionIndex) {
            throw new Error('La pregunta ha cambiado.');
          }
          const freshRound = fresh.rounds[fresh.currentRound - 1];
          if (!freshRound?.questions[fresh.currentQuestionIndex]) throw new Error('Pregunta no disponible.');
          const existing = fresh.answers?.[key]?.[user.uid];
          if (existing) return;

          const startedAt = fresh.questionStartTime ?? Date.now();
          if (answer !== '' && Date.now() - startedAt > QUESTION_TIME * 1000 + ANSWER_GRACE_MS) {
            throw new Error('Se agotó el tiempo.');
          }

          transaction.update(gameRef, {
            [`answers.${key}.${user.uid}`]: { answer },
          });
        });
        setSelectedAnswer(answer);
      } catch (error) {
        console.error('Failed to submit answer:', error);
        toast({ title: 'No se pudo enviar la respuesta', description: errorMessage(error), variant: 'destructive' });
      }
    },
    [firestore, gameRef, user, game, currentQuestion, answersForCurrentQuestion, toast]
  );

  /**
   * Host-only, idempotent resolution of the current question in one fresh
   * transaction: fills blanks for anyone who did not answer once time is up,
   * increments correctAnswers by 1 for correct answers and marks
   * `scoreApplied` on both players' answers. Returns true when the round is
   * resolved (including when it already was), false when it cannot be resolved
   * yet (not enough data / not expired).
   */
  const resolveQuestion = useCallback(
    async (key: string): Promise<boolean> => {
      if (!firestore || !gameRef || !user) return false;

      return runTransaction(firestore, async (transaction) => {
        const freshDoc = await transaction.get(gameRef);
        if (!freshDoc.exists()) return false;
        const fresh = { id: freshDoc.id, ...freshDoc.data() } as PvPGame;
        if (fresh.playerIds[0] !== user.uid) return false;
        if (fresh.status !== 'ongoing') return false;
        if (answerKey(fresh.currentRound, fresh.currentQuestionIndex) !== key) return true;
        if (fresh.playerIds.length !== 2) return false;

        const roundData = fresh.rounds[fresh.currentRound - 1];
        const question = roundData?.questions[fresh.currentQuestionIndex];
        if (!question) return false;

        const currentAnswers = fresh.answers?.[key] || {};
        const both = fresh.playerIds.every((id) => !!currentAnswers[id]);
        if (!both) {
          const startedAt = fresh.questionStartTime ?? 0;
          if (Date.now() - startedAt < QUESTION_TIME * 1000) return false; // still time to answer
        }

        const alreadyApplied = fresh.playerIds.every((id) => currentAnswers[id]?.scoreApplied === true);
        if (alreadyApplied) return true;

        const updates: UpdateData<PvPGame> = {};
        for (const playerId of fresh.playerIds) {
          const record = currentAnswers[playerId];
          if (record?.scoreApplied) continue;
          const playerAnswer = record?.answer ?? '';
          if (!record) {
            updates[`answers.${key}.${playerId}`] = { answer: '', scoreApplied: true };
          } else {
            updates[`answers.${key}.${playerId}.scoreApplied`] = true;
          }
          if (playerAnswer === question.correctAnswer) {
            updates[`players.${playerId}.correctAnswers`] = (fresh.players[playerId]?.correctAnswers ?? 0) + 1;
          }
        }
        if (Object.keys(updates).length === 0) return true;
        transaction.update(gameRef, updates);
        return true;
      });
    },
    [firestore, gameRef, user]
  );

  const advanceGameState = useCallback(
    async (round: number, questionIndex: number): Promise<boolean> => {
      if (!firestore || !gameRef || !user) return false;
      const key = answerKey(round, questionIndex);
      return runTransaction(firestore, async (transaction) => {
        const freshDoc = await transaction.get(gameRef);
        if (!freshDoc.exists()) return true;
        const fresh = { id: freshDoc.id, ...freshDoc.data() } as PvPGame;
        if (fresh.playerIds[0] !== user.uid) return true;
        if (fresh.status !== 'ongoing') return true;
        if (answerKey(fresh.currentRound, fresh.currentQuestionIndex) !== key) return true;

        const questionsInRound = fresh.rounds[fresh.currentRound - 1]?.questions.length ?? 0;
        const nextQuestionIndex = fresh.currentQuestionIndex + 1;
        if (nextQuestionIndex < questionsInRound) {
          transaction.update(gameRef, {
            currentQuestionIndex: nextQuestionIndex,
            questionStartTime: Date.now(),
          });
          return true;
        }
        const nextRound = fresh.currentRound + 1;
        if (nextRound <= fresh.rounds.length) {
          transaction.update(gameRef, {
            currentRound: nextRound,
            currentQuestionIndex: 0,
            questionStartTime: Date.now(),
          });
          return true;
        }
        const winner = computeWinner(fresh);
        transaction.update(gameRef, {
          status: 'finished',
          reason: 'completed',
          ...(winner ? { winner } : {}),
        });
        return true;
      });
    },
    [firestore, gameRef, user]
  );

  // Host drives the round from fresh state: resolve (score) first, then wait
  // for the visual pause and advance. Only one flow runs per question key.
  // Deps are primitives so score/answer updates on the same question do not
  // cancel the in-flight flow.
  const round = game?.currentRound ?? 0;
  const questionIndex = game?.currentQuestionIndex ?? 0;
  const currentKey = game && currentRoundData && currentQuestion ? answerKey(round, questionIndex) : '';
  const shouldResolve = useMemo(() => {
    if (!game || !user || !isHost || game.status !== 'ongoing' || !currentKey) return false;
    if (timeLeft <= 0) return true;
    if (!hasTwoPlayers) return false;
    const currentAnswers = game.answers?.[currentKey] || {};
    return game.playerIds.every((id) => !!currentAnswers[id]);
  }, [game, user, isHost, currentKey, timeLeft, hasTwoPlayers]);

  useEffect(() => {
    if (!shouldResolve || !isHost || !user || !currentKey) return;
    if (resolvingKeyRef.current === currentKey) return;
    resolvingKeyRef.current = currentKey;

    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const retry = () => {
      resolvingKeyRef.current = null;
      retryTimer = setTimeout(() => {
        if (!cancelled) setFlowRetry((n) => n + 1);
      }, SYNC_RETRY_DELAY);
    };
    const run = async () => {
      try {
        const resolved = await resolveQuestion(currentKey);
        if (cancelled) return;
        if (!resolved) {
          // Server clock says time is not up yet; try again shortly.
          retry();
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, BOTH_ANSWERED_DELAY));
        if (cancelled) return;
        const advanced = await advanceGameState(round, questionIndex);
        if (!advanced && !cancelled) retry();
      } catch (error) {
        console.error('Error resolving/advancing the round:', error);
        if (!cancelled) retry();
      }
    };
    void run();
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [shouldResolve, isHost, user, currentKey, round, questionIndex, resolveQuestion, advanceGameState, flowRetry]);

  // A real-time listener must only mirror server state into React state.
  useEffect(() => {
    if (!gameRef || !gameId || !user) return;
    const unsubscribe = onSnapshot(
      gameRef,
      (snap) => {
        if (!snap.exists()) {
          if (!redirectingRef.current) {
            redirectingRef.current = true;
            toast({ title: 'Sala no encontrada', description: 'La sala ha sido eliminada.', variant: 'destructive' });
            router.replace('/');
          }
          return;
        }
        const data = { id: snap.id, ...snap.data() } as PvPGame;
        if (!data.playerIds.includes(user.uid)) {
          if (!redirectingRef.current) {
            redirectingRef.current = true;
            router.replace('/');
          }
          return;
        }
        setGame(data);
        if (data.status === 'finished' && !redirectingRef.current) {
          redirectingRef.current = true;
          router.replace(`/pvp/results/${gameId}`);
        }
      },
      (error) => {
        console.error('Error listening to game changes:', error);
        if (!redirectingRef.current) {
          redirectingRef.current = true;
          toast({ title: 'Error de conexión', description: 'Se perdió la conexión con la partida.', variant: 'destructive' });
          router.replace('/');
        }
      }
    );
    return () => unsubscribe();
  }, [gameRef, gameId, router, user, toast]);

  // Reset selection when the question changes.
  useEffect(() => {
    setSelectedAnswer(null);
    setTimeLeft(QUESTION_TIME);
    timeoutAnswerSentRef.current = null;
  }, [currentAnswerKey]);

  // Local clock derived from the shared start timestamp.
  useEffect(() => {
    if (!game || game.status !== 'ongoing') {
      setTimeLeft(QUESTION_TIME);
      return;
    }
    const startTime = game.questionStartTime ?? Date.now();
    const tick = () => {
      const elapsed = (Date.now() - startTime) / 1000;
      setTimeLeft(Math.max(0, Math.ceil(QUESTION_TIME - elapsed)));
    };
    tick();
    const interval = setInterval(tick, 500);
    return () => clearInterval(interval);
  }, [game]);

  // Non-host players who never answer get a blank answer recorded at timeout so
  // the host can resolve the question without waiting for them.
  useEffect(() => {
    if (!game || !user || !gameRef || isHost) return;
    if (game.status !== 'ongoing' || !currentQuestion) return;
    if (timeLeft > 0) return;
    const key = answerKey(game.currentRound, game.currentQuestionIndex);
    if (answersForCurrentQuestion[user.uid]) return;
    if (timeoutAnswerSentRef.current === key) return;
    timeoutAnswerSentRef.current = key;
    void handleAnswer('');
  }, [game, user, gameRef, isHost, currentQuestion, timeLeft, answersForCurrentQuestion, handleAnswer]);

  // Sync selectedAnswer with the stored answer for the current question.
  useEffect(() => {
    if (!user) return;
    const stored = answersForCurrentQuestion[user.uid]?.answer ?? null;
    setSelectedAnswer(stored);
  }, [answersForCurrentQuestion, user]);

  const handleLeaveGame = async () => {
    if (!firestore || !gameRef || !user || !game) {
      router.replace('/');
      return;
    }
    if (isLeaving) return;
    setIsLeaving(true);
    try {
      if (game.status === 'waiting') {
        if (isHost && game.playerIds.length === 1) {
          await runTransaction(firestore, async (transaction) => {
            const freshDoc = await transaction.get(gameRef);
            if (!freshDoc.exists()) return;
            const fresh = freshDoc.data() as PvPGame;
            if (fresh.playerIds[0] === user.uid && fresh.playerIds.length === 1 && fresh.status === 'waiting') {
              transaction.delete(gameRef);
            }
          });
        } else {
          await runTransaction(firestore, async (transaction) => {
            const freshDoc = await transaction.get(gameRef);
            if (!freshDoc.exists()) return;
            const fresh = { id: freshDoc.id, ...freshDoc.data() } as PvPGame;
            if (fresh.status !== 'waiting' || !fresh.playerIds.includes(user.uid)) return;

            if (fresh.playerIds[0] === user.uid) {
              // Host leaves a two-player room: promote the other player.
              const remainingId = fresh.playerIds.find((id) => id !== user.uid);
              if (!remainingId) return;
              const remaining = fresh.players[remainingId];
              if (!remaining) return;
              transaction.update(gameRef, {
                playerIds: [remainingId],
                players: { [remainingId]: remaining },
              });
            } else {
              const remainingId = fresh.playerIds[0];
              const remaining = fresh.players[remainingId];
              if (!remaining) return;
              transaction.update(gameRef, {
                playerIds: [remainingId],
                players: { [remainingId]: remaining },
              });
            }
          });
        }
      } else if (game.status === 'ongoing') {
        const opponentId = game.playerIds.find((id) => id !== user.uid) ?? null;
        await runTransaction(firestore, async (transaction) => {
          const freshDoc = await transaction.get(gameRef);
          if (!freshDoc.exists()) return;
          const fresh = { id: freshDoc.id, ...freshDoc.data() } as PvPGame;
          if (fresh.status !== 'ongoing' || !fresh.playerIds.includes(user.uid)) return;
          transaction.update(gameRef, {
            status: 'finished',
            reason: 'abandoned',
            winner: opponentId,
          });
        });
      }
    } catch (error) {
      console.error('Error leaving game:', error);
      toast({ title: 'Error al salir', description: errorMessage(error), variant: 'destructive' });
    } finally {
      setIsLeaving(false);
      router.replace('/');
    }
  };

  const copyRoomId = async () => {
    if (!gameId) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(gameId);
      } else if (roomIdRef.current) {
        const range = document.createRange();
        range.selectNodeContents(roomIdRef.current);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
        document.execCommand('copy');
        selection?.removeAllRanges();
      }
      setCopied(true);
      toast({ title: '¡Copiado!', description: 'Código de la sala copiado al portapapeles.' });
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Error copying room id:', err);
      toast({ title: 'Error', description: 'No se pudo copiar el código.', variant: 'destructive' });
    }
  };

  if (!isReady || !game || !user || !me) {
    return <div className="flex h-screen w-full items-center justify-center"><Logo className="animate-pulse" /></div>;
  }

  if (game.status === 'waiting') {
    return (
      <div className="flex flex-col h-screen w-full items-center justify-center text-center p-4 bg-background">
        <Logo className="mb-8" />
        <h1 className="text-3xl font-bold font-headline mb-2">Sala de Espera</h1>
        <p className="text-muted-foreground mb-6">
          {isHost ? 'Esperando a que se una un oponente...' : 'Esperando a que el anfitrión inicie la partida...'}
        </p>
        <div className="flex flex-col items-center gap-4 text-xl mb-8 w-full max-w-xs">
          <div className="flex items-center justify-between w-full p-3 bg-card rounded-lg border">
            <div className="flex items-center gap-2 min-w-0">
              <User className="h-6 w-6 text-primary shrink-0" aria-hidden="true" />
              <span className="font-bold truncate">{me.name}</span>
            </div>
            {isHost && (
              <span title="Anfitrión" aria-label="Anfitrión">
                <Shield className="h-6 w-6 text-yellow-500" aria-hidden="true" />
              </span>
            )}
          </div>
          <div className="flex items-center justify-between w-full p-3 bg-card rounded-lg border">
            {opponent ? (
              <div className="flex flex-col items-center gap-1 min-w-0">
                <div className="flex items-center gap-2">
                  <User className="h-6 w-6 text-primary shrink-0" aria-hidden="true" />
                  <span className="font-bold truncate">{opponent.name}</span>
                </div>
                <span className={cn('text-xs font-medium', opponent.isReady ? 'text-green-600 dark:text-green-400' : 'text-yellow-500 dark:text-yellow-400')}>
                  {opponent.isReady ? 'Listo' : 'Esperando...'}
                </span>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-muted-foreground">
                <User className="h-6 w-6 animate-pulse" aria-hidden="true" />
                <span>Buscando...</span>
              </div>
            )}
          </div>
        </div>

        <div className="mb-8">
          <p className="text-sm text-muted-foreground mb-2">Código de la sala:</p>
          <div className="flex items-center gap-2 bg-card border rounded-lg px-4 py-2 font-mono text-2xl">
            <span ref={roomIdRef}>{gameId}</span>
            <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={copyRoomId} aria-label="Copiar código de la sala">
              {copied ? <Check className="h-5 w-5 text-green-500" /> : <Copy className="h-5 w-5" />}
            </Button>
          </div>
        </div>

        {isHost && opponent && (
          <Button type="button" onClick={handleStartGame} disabled={isStartingGame} size="lg" className="h-14 text-xl">
            {isStartingGame ? <><Loader className="animate-spin mr-2" /> Iniciando...</> : '¡Empezar Duelo!'}
          </Button>
        )}

        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button type="button" variant="ghost" className="absolute bottom-6 text-muted-foreground" disabled={isLeaving}>
              <XCircle className="mr-2 h-4 w-4" aria-hidden="true" />
              Salir de la Sala
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>¿Abandonar la partida?</AlertDialogTitle>
              <AlertDialogDescription>
                {isHost && game.playerIds.length === 2
                  ? 'El otro jugador pasará a ser el anfitrión y se quedará en la sala.'
                  : 'Si abandonas, la sala se cerrará. ¿Estás seguro?'}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancelar</AlertDialogCancel>
              <AlertDialogAction onClick={handleLeaveGame} disabled={isLeaving} className="bg-destructive hover:bg-destructive/90">Abandonar</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    );
  }

  if (!opponent || !currentQuestion) {
    return (
      <div className="flex h-screen w-full flex-col gap-3 items-center justify-center">
        <Loader className="h-8 w-8 animate-spin text-primary" aria-hidden="true" />
        <p>Sincronizando partida...</p>
      </div>
    );
  }

  const getButtonState = (option: string) => {
    if (!showResults) {
      return selectedAnswer === option ? 'selected' : 'default';
    }
    if (option === currentQuestion.correctAnswer) return 'correct';
    if (selectedAnswer === option && selectedAnswer !== currentQuestion.correctAnswer) return 'incorrect';
    return 'disabled';
  };

  return (
    <div className="flex flex-col h-screen bg-background p-4 sm:p-6 md:p-8 font-body">
      <header className="grid grid-cols-3 items-center gap-4 mb-4">
        <div className="flex items-center gap-2 min-w-0">
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button type="button" variant="ghost" size="icon" className="text-muted-foreground hover:text-destructive shrink-0" aria-label="Abandonar la partida" disabled={isLeaving}>
                <LogOut className="h-5 w-5" aria-hidden="true" />
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>¿Abandonar la partida?</AlertDialogTitle>
                <AlertDialogDescription>
                  Si abandonas, tu oponente ganará la partida inmediatamente. ¿Estás seguro?
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancelar</AlertDialogCancel>
                <AlertDialogAction onClick={handleLeaveGame} disabled={isLeaving} className="bg-destructive hover:bg-destructive/90">Abandonar</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          <div className="text-left min-w-0">
            <p className="font-bold text-lg truncate">{me.name}</p>
            <p className="text-2xl font-headline text-primary">{me.correctAnswers}</p>
          </div>
        </div>
        <div className="text-center">
          <p className="text-sm text-muted-foreground">Ronda {game.currentRound}/{game.rounds.length}</p>
          <p className="text-lg font-bold">{`${timeLeft}s`}</p>
        </div>
        <div className="text-right min-w-0">
          <p className="font-bold text-lg truncate">{opponent.name}</p>
          <p className="text-lg font-bold">{opponent.correctAnswers}</p>
          {showResults && answersForCurrentQuestion[opponent.id] && (
            <span className={cn('text-xs font-semibold', answersForCurrentQuestion[opponent.id].answer === currentQuestion.correctAnswer ? 'text-green-600 dark:text-green-400' : 'text-destructive')}>
              {answersForCurrentQuestion[opponent.id].answer === currentQuestion.correctAnswer ? '✓ Correcto' : '✗ Incorrecto'}
            </span>
          )}
          {!showResults && iHaveAnswered && !answersForCurrentQuestion[opponent.id] && (
            <span className="text-xs font-semibold text-muted-foreground">Esperando respuesta...</span>
          )}
        </div>
      </header>
      <div className="grid grid-cols-3 items-center gap-4 mb-4 h-6">
        <div className="flex justify-start">
          {showResults && iHaveAnswered && (myAnswerIsCorrect
            ? <CheckCircle className="h-6 w-6 text-green-500" aria-label="Respuesta correcta" />
            : <XCircle className="h-6 w-6 text-destructive" aria-label="Respuesta incorrecta" />)}
        </div>
        <div></div>
        <div className="flex justify-end">
          {showResults && answersForCurrentQuestion[opponent.id] && (answersForCurrentQuestion[opponent.id].answer === currentQuestion.correctAnswer
            ? <CheckCircle className="h-6 w-6 text-green-500" aria-label="El oponente respondió correctamente" />
            : <XCircle className="h-6 w-6 text-destructive" aria-label="El oponente respondió incorrectamente" />)}
        </div>
      </div>

      <div className="mb-6">
        <Progress value={(timeLeft / QUESTION_TIME) * 100} className="h-3" />
      </div>

      <main className="flex-grow flex flex-col items-center justify-center text-center">
        <div className="w-full max-w-2xl animate-bounce-in">
          <p className="text-sm font-semibold text-accent mb-2">{currentRoundData?.category}</p>
          <h2 className="text-2xl sm:text-3xl font-semibold">{currentQuestion.questionText}</h2>
        </div>
      </main>

      <footer className="mt-6 w-full max-w-2xl mx-auto">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {currentQuestion.options.map((option) => {
            const buttonState = getButtonState(option);
            const isMyAnswer = selectedAnswer === option;
            const isOpponentAnswer = !!opponent.id && showResults && answersForCurrentQuestion[opponent.id]?.answer === option;

            return (
              <Button
                type="button"
                key={option}
                onClick={() => handleAnswer(option)}
                disabled={iHaveAnswered || showResults}
                aria-pressed={isMyAnswer}
                className={cn(
                  'h-auto min-h-[4rem] text-base whitespace-normal text-wrap justify-start p-4 text-left transition-all duration-300 relative',
                  {
                    'bg-green-500 hover:bg-green-500/90 text-white': buttonState === 'correct',
                    'bg-destructive hover:bg-destructive/90 text-white animate-shake': buttonState === 'incorrect',
                    'bg-card/80 text-foreground/70 opacity-70 cursor-not-allowed': buttonState === 'disabled',
                    'bg-card hover:bg-secondary': buttonState === 'default',
                    'border-primary border-2 shadow-lg': buttonState === 'selected',
                  }
                )}
              >
                <div className="flex items-center w-full">
                  <div className="mr-4">
                    {(buttonState === 'correct') && <CheckCircle aria-hidden="true" />}
                    {(buttonState === 'incorrect') && <XCircle aria-hidden="true" />}
                    {(buttonState === 'disabled' || buttonState === 'default' || buttonState === 'selected') && <HelpCircle className="opacity-50" aria-hidden="true" />}
                  </div>
                  <span className={cn("flex-grow", { "text-white": buttonState === 'correct' || buttonState === 'incorrect' })}>
                    {option}
                  </span>
                </div>
                {isOpponentAnswer && !isMyAnswer && (
                  <span title={opponent.name} aria-label={`${opponent.name} eligió esta opción`} className="absolute right-4 top-1/2 -translate-y-1/2">
                    <User className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
                  </span>
                )}
              </Button>
            );
          })}
        </div>
      </footer>
    </div>
  );
}

function computeWinner(game: PvPGame): string | undefined {
  const [a, b] = game.playerIds;
  if (!a || !b) return a;
  const scoreA = game.players[a]?.correctAnswers ?? 0;
  const scoreB = game.players[b]?.correctAnswers ?? 0;
  if (scoreA > scoreB) return a;
  if (scoreB > scoreA) return b;
  return undefined;
}
