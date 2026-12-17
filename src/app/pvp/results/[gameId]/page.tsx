'use client';

import { useEffect, useState, useCallback, useMemo } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { FirebaseError } from 'firebase/app';
import { doc, onSnapshot, runTransaction } from 'firebase/firestore';
import { useFirebase } from '@/firebase';
import { Award, Repeat, Home, Swords, Trophy, X, User, Loader } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { PvPGame, PvPPlayer } from '@/lib/definitions';
import Logo from '@/components/Logo';
import { cn } from '@/lib/utils';
import { useToast } from '@/hooks/use-toast';

function errorMessage(error: unknown): string {
  if (error instanceof FirebaseError) {
    if (error.code === 'permission-denied') return 'No tienes permisos para esta acción.';
    if (error.code === 'unavailable') return 'Sin conexión con el servidor. Inténtalo de nuevo.';
  }
  if (error instanceof Error) return error.message;
  return 'No se pudo reiniciar la partida. Intenta crear una nueva.';
}

export default function PvPResultsPage() {
  const router = useRouter();
  const params = useParams();
  const rawGameId = params?.gameId;
  const gameId = Array.isArray(rawGameId) ? rawGameId[0] : rawGameId;
  const { user, isUserLoading, firestore } = useFirebase();
  const { toast } = useToast();

  const [game, setGame] = useState<PvPGame | null>(null);
  const [loading, setLoading] = useState(true);
  const [isResetting, setIsResetting] = useState(false);

  const gameRef = useMemo(() => {
    if (!firestore || !gameId) return null;
    return doc(firestore, 'pvpGames', gameId);
  }, [firestore, gameId]);

  // Live listener: redirects non-players home, the waiting room when the host
  // starts a rematch, and shows results once the game is finished.
  useEffect(() => {
    if (!firestore || !gameId || !gameRef || isUserLoading) return;
    if (!user) {
      router.replace('/');
      return;
    }
    const unsubscribe = onSnapshot(
      gameRef,
      (snap) => {
        if (!snap.exists()) {
          router.replace('/');
          return;
        }
        const data = { id: snap.id, ...snap.data() } as PvPGame;
        if (!data.playerIds.includes(user.uid)) {
          router.replace('/');
          return;
        }
        if (data.status === 'waiting') {
          router.replace(`/pvp/game/${gameId}`);
          return;
        }
        if (data.status === 'ongoing') {
          router.replace(`/pvp/game/${gameId}`);
          return;
        }
        setGame(data);
        setLoading(false);
      },
      (error) => {
        console.error('Error fetching game results:', error);
        toast({ title: 'Error de conexión', description: 'No se pudieron cargar los resultados.', variant: 'destructive' });
        router.replace('/');
      }
    );
    return () => unsubscribe();
  }, [firestore, gameId, gameRef, user, isUserLoading, router, toast]);

  const isHost = !!game && !!user && game.playerIds[0] === user.uid;

  const handlePlayAgain = useCallback(async () => {
    if (!firestore || !gameRef || !game || !user) return;
    if (!isHost) {
      toast({ title: 'Solo el anfitrión', description: 'Solo quien creó la sala puede iniciar la revancha.', variant: 'destructive' });
      return;
    }
    setIsResetting(true);
    try {
      await runTransaction(firestore, async (transaction) => {
        const freshDoc = await transaction.get(gameRef);
        if (!freshDoc.exists()) throw new Error('La partida ya no existe.');
        const fresh = { id: freshDoc.id, ...freshDoc.data() } as PvPGame;
        if (fresh.status !== 'finished') throw new Error('La partida ya fue reiniciada.');
        if (fresh.playerIds[0] !== user.uid) throw new Error('Solo el anfitrión puede iniciar la revancha.');
        if (fresh.playerIds.length !== 2) throw new Error('Se necesita un oponente para la revancha.');

        const players: Record<string, PvPPlayer> = {};
        for (const playerId of fresh.playerIds) {
          const player = fresh.players[playerId];
          if (!player) throw new Error('Faltan datos de un jugador.');
          players[playerId] = { ...player, id: playerId, name: player.name, correctAnswers: 0, isReady: false };
        }

        transaction.update(gameRef, {
          status: 'waiting',
          currentRound: 0,
          currentQuestionIndex: 0,
          rounds: [],
          answers: {},
          questionStartTime: 0,
          winner: '',
          reason: '',
          players,
        });
      });
      // Navigation is driven by the snapshot listener (status becomes waiting).
    } catch (error) {
      console.error('Error resetting game:', error);
      toast({ title: 'Error al reiniciar', description: errorMessage(error), variant: 'destructive' });
    } finally {
      setIsResetting(false);
    }
  }, [firestore, gameRef, game, user, isHost, toast]);

  if (loading || isUserLoading || !game || !user) {
    return <div className="flex h-screen w-full items-center justify-center"><Logo className="animate-pulse" /></div>;
  }

  const me = game.players[user.uid];
  if (!me) {
    return <div className="flex h-screen w-full items-center justify-center"><Logo className="animate-pulse" /></div>;
  }
  const opponentId = game.playerIds.find((id) => id !== user.uid);
  const opponent: PvPPlayer = opponentId
    ? game.players[opponentId] ?? { name: 'Oponente', correctAnswers: 0, id: opponentId, isReady: false }
    : { name: 'Oponente', correctAnswers: 0, id: '', isReady: false };

  let isWinner = false;
  let isTie = false;
  let resultText = '';
  let subText = 'Resumen final del duelo.';

  if (game.reason === 'abandoned') {
    isWinner = game.winner === user.uid;
    isTie = !isWinner && !game.winner;
    resultText = isTie ? 'Partida abandonada' : isWinner ? '¡Has Ganado!' : 'Derrota';
    subText = isTie
      ? 'La partida terminó sin un ganador.'
      : isWinner
        ? `${opponent.name || 'Tu oponente'} ha abandonado la partida.`
        : 'Abandonaste la partida.';
  } else {
    isWinner = me.correctAnswers > opponent.correctAnswers;
    isTie = me.correctAnswers === opponent.correctAnswers;
    if (isTie) {
      resultText = '¡Es un Empate!';
    } else {
      resultText = isWinner ? '¡Has Ganado!' : 'Has Perdido...';
    }
  }

  return (
    <main className="flex min-h-screen w-full flex-col items-center justify-center p-4 sm:p-6 md:p-8 bg-gradient-to-br from-background to-secondary/50">
      <Card className="w-full max-w-2xl animate-bounce-in shadow-2xl bg-card/80 backdrop-blur-sm">
        <CardHeader className="text-center p-6">
          <div className="mx-auto mb-2">
            {isWinner && <Trophy className="h-16 w-16 text-yellow-400" aria-hidden="true" />}
            {isTie && <Swords className="h-16 w-16 text-muted-foreground" aria-hidden="true" />}
            {!isWinner && !isTie && <X className="h-16 w-16 text-destructive" aria-hidden="true" />}
          </div>
          <CardTitle className="text-3xl font-bold font-headline">{resultText}</CardTitle>
          <CardDescription>{subText}</CardDescription>
        </CardHeader>
        <CardContent className="p-6 pt-0">
          <div className={cn(
            'flex justify-between items-center p-4 rounded-lg mb-2 border-2',
            isWinner ? 'bg-green-100/80 border-green-500' : 'bg-card'
          )}>
            <div className="flex items-center gap-3 min-w-0">
              {isWinner && <Award className="h-6 w-6 text-yellow-500 shrink-0" aria-hidden="true" />}
              {!isWinner && <User className="h-6 w-6 text-muted-foreground shrink-0" aria-hidden="true" />}
              <p className="font-bold text-lg truncate">{me.name} (Tú)</p>
            </div>
            <p className="text-2xl font-bold text-primary">{me.correctAnswers}</p>
          </div>

          {opponentId && (
            <div className={cn(
              'flex justify-between items-center p-4 rounded-lg mb-6 border-2',
              !isWinner && !isTie ? 'bg-green-100/80 border-green-500' : 'bg-card'
            )}>
              <div className="flex items-center gap-3 min-w-0">
                {!isWinner && !isTie && <Award className="h-6 w-6 text-yellow-500 shrink-0" aria-hidden="true" />}
                {(isWinner || isTie) && <User className="h-6 w-6 text-muted-foreground shrink-0" aria-hidden="true" />}
                <p className="font-bold text-lg truncate">{opponent.name}</p>
              </div>
              <p className="text-2xl font-bold text-primary">{opponent.correctAnswers}</p>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-8">
            <Button asChild variant="outline" size="lg" className="w-full h-14 text-base">
              <Link href="/" className="inline-flex items-center justify-center">
                <Home className="mr-2 h-5 w-5" aria-hidden="true" />
                Volver al Menú
              </Link>
            </Button>
            <Button
              type="button"
              onClick={handlePlayAgain}
              disabled={isResetting || !isHost || game.playerIds.length !== 2}
              size="lg"
              className="w-full h-14 text-base bg-accent hover:bg-accent/90 text-accent-foreground"
            >
              {isResetting ? <Loader className="animate-spin" aria-hidden="true" /> : <Repeat className="mr-2 h-5 w-5" aria-hidden="true" />}
              Jugar de Nuevo
            </Button>
          </div>
          <p className="mt-3 text-center text-xs text-muted-foreground">
            {!isHost
              ? 'Solo el anfitrión puede iniciar una revancha. Espera a que reinicie la sala.'
              : game.playerIds.length !== 2
                ? 'Se necesita un oponente para jugar otra vez.'
                : 'La revancha mantiene la misma sala y el mismo código.'}
          </p>
        </CardContent>
      </Card>
    </main>
  );
}
