'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Brain, Clapperboard, FlaskConical, Globe, Music, Shuffle, Target, InfinityIcon, Ghost, Github, Swords, Loader, PlusCircle, LogIn, Utensils, Star, Trophy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import type { Category, GameMode } from '@/lib/definitions';
import Logo from '@/components/Logo';
import { useToast } from '@/hooks/use-toast';
import { useFirebase } from '@/firebase';
import { FirebaseError } from 'firebase/app';
import { serverTimestamp, doc, runTransaction } from 'firebase/firestore';
import { signInAnonymously } from 'firebase/auth';
import { reportAuthError } from '@/firebase/auth-error';
import { normalizeRoomCode, getHighScoreKey } from '@/lib/quiz';
import { useRouter } from 'next/navigation';

const categories = [
  { id: 'Mix', name: 'Mix', icon: Shuffle },
  { id: 'CulturaGeneral', name: 'General', icon: Globe },
  { id: 'CienciaTech', name: 'Ciencia', icon: FlaskConical },
  { id: 'Musica', name: 'Música', icon: Music },
  { id: 'CineTV', name: 'Cine/TV', icon: Clapperboard },
  { id: 'Adivinanzas', name: 'Adivinanzas', icon: Brain },
  { id: 'Terror', name: 'Terror', icon: Ghost, selectedClassName: 'bg-black text-accent border-accent' },
  { id: 'Cocina', name: 'Cocina', icon: Utensils },
] as const;

const gameModes = [
  { id: 'fixed', name: '10 Preguntas', icon: Target },
  { id: 'survival', name: 'Supervivencia', icon: InfinityIcon },
  { id: 'pvp', name: 'Duelo 1 vs 1', icon: Swords },
] as const;


const ROOM_CODE_LENGTH = 6;
const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_PLAYER_NAME = 30;
const MAX_ROOM_ATTEMPTS = 5;

function generateRoomCode(): string {
  let code = '';
  const random = new Uint32Array(ROOM_CODE_LENGTH);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(random);
  } else {
    for (let i = 0; i < ROOM_CODE_LENGTH; i++) random[i] = Math.floor(Math.random() * 0xffffffff);
  }
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    code += ROOM_CODE_ALPHABET[random[i] % ROOM_CODE_ALPHABET.length];
  }
  return code;
}

function joinErrorMessage(error: unknown): string {
  if (error instanceof FirebaseError) {
    if (error.code === 'permission-denied') return 'No se pudo unir a la sala: no tienes permisos o la sala ya no está disponible.';
    if (error.code === 'unavailable') return 'Sin conexión con el servidor. Inténtalo de nuevo.';
  }
  if (error instanceof Error && error.message) return error.message;
  return 'No se pudo unir a la sala. Verifica el código e inténtalo de nuevo.';
}

export default function Home() {
  const [selectedCategory, setSelectedCategory] = useState<Category>('Mix');
  const [selectedMode, setSelectedMode] = useState<GameMode>('fixed');
  const [playerName, setPlayerName] = useState('');
  const [roomId, setRoomId] = useState('');
  const [isCreatingRoom, setIsCreatingRoom] = useState(false);
  const [isJoiningRoom, setIsJoiningRoom] = useState(false);
  const [highScores, setHighScores] = useState<Record<string, number>>({});

  const { toast } = useToast();
  const { firestore, auth, user, isReady, isUserLoading, userError } = useFirebase();
  const router = useRouter();

  const [isRetryingAuth, setIsRetryingAuth] = useState(false);

  useEffect(() => {
    const scores: Record<string, number> = {};
    for (const cat of ['Mix', 'CulturaGeneral', 'CienciaTech', 'Musica', 'CineTV', 'Adivinanzas', 'Terror', 'Cocina'] as const) {
      for (const mode of ['fixed', 'survival'] as const) {
        const key = getHighScoreKey(cat, mode);
        const raw = localStorage.getItem(key);
        if (raw) scores[key] = parseInt(raw, 10) || 0;
      }
    }
    setHighScores(scores);
  }, []);

  const getHighScore = (cat: Category, mode: GameMode) => highScores[getHighScoreKey(cat, mode)] ?? 0;

  const handleRetryAuth = async () => {
    if (!auth || isRetryingAuth) return;
    setIsRetryingAuth(true);
    try {
      await signInAnonymously(auth);
    } catch (error) {
      console.error('Retrying anonymous sign-in failed:', error);
      reportAuthError(error);
    } finally {
      setIsRetryingAuth(false);
    }
  };

  const handlePvpAction = async (action: 'create' | 'join') => {
    if (!isReady || !firestore || !user) {
      toast({ title: "Inicializando...", description: "El sistema de autenticación se está preparando. Inténtalo de nuevo.", variant: "destructive" });
      return;
    }
    const name = playerName.trim().slice(0, MAX_PLAYER_NAME);
    if (!name) {
      toast({ title: "Nombre requerido", description: "Por favor, introduce tu nombre de jugador.", variant: "destructive" });
      return;
    }

    if (action === 'create') {
      if (isCreatingRoom || isJoiningRoom) return;
      setIsCreatingRoom(true);
      try {
        let newRoomId = '';
        let created = false;
        for (let attempt = 0; attempt < MAX_ROOM_ATTEMPTS && !created; attempt++) {
          const candidate = generateRoomCode();
          const gameRef = doc(firestore, 'pvpGames', candidate);
          const newGameData = {
            status: 'waiting',
            players: { [user.uid]: { id: user.uid, name, correctAnswers: 0, isReady: false } },
            playerIds: [user.uid],
            category: selectedCategory,
            createdAt: serverTimestamp(),
            currentRound: 0,
            currentQuestionIndex: 0,
            rounds: [],
            answers: {},
          };
          created = await runTransaction(firestore, async (transaction) => {
            const existing = await transaction.get(gameRef);
            if (existing.exists()) return false;
            transaction.set(gameRef, newGameData);
            return true;
          });
          if (created) newRoomId = candidate;
        }
        if (!created) throw new Error('No se pudo generar un código de sala disponible. Inténtalo de nuevo.');
        router.push(`/pvp/game/${newRoomId}`);
      } catch (error) {
        console.error("Error creando la sala:", error);
        toast({ title: "Error", description: joinErrorMessage(error), variant: "destructive" });
      } finally {
        setIsCreatingRoom(false);
      }
    } else if (action === 'join') {
      const code = normalizeRoomCode(roomId);
      if (!code) {
        toast({ title: "Código de sala requerido", description: "Por favor, introduce el código de la sala.", variant: "destructive" });
        return;
      }
      if (code.length !== ROOM_CODE_LENGTH) {
        toast({ title: "Código inválido", description: `El código debe tener ${ROOM_CODE_LENGTH} caracteres.`, variant: "destructive" });
        return;
      }
      if (isCreatingRoom || isJoiningRoom) return;
      setIsJoiningRoom(true);
      try {
        const gameRef = doc(firestore, 'pvpGames', code);

        await runTransaction(firestore, async (transaction) => {
          const freshGameDoc = await transaction.get(gameRef);
          if (!freshGameDoc.exists() || freshGameDoc.data().status !== 'waiting') {
            throw new Error("La sala no existe o ya está en curso.");
          }

          const gameData = freshGameDoc.data();
          // Prevent joining own game or if the room is full
          if (gameData.playerIds.includes(user.uid) || gameData.playerIds.length >= 2) {
            throw new Error("No puedes unirte a esta sala.");
          }

          const newPlayer = { id: user.uid, name, correctAnswers: 0, isReady: false };

          transaction.update(gameRef, {
            [`players.${user.uid}`]: newPlayer,
            playerIds: [...gameData.playerIds, user.uid],
          });
        });

        router.push(`/pvp/game/${code}`);

      } catch (error) {
        console.error("Error al unirse a la sala:", error);
        toast({ title: "Error al unirse", description: joinErrorMessage(error), variant: "destructive" });
      } finally {
        setIsJoiningRoom(false);
      }
    }
  };

  return (
    <div className="min-h-screen w-full flex flex-col items-center justify-center p-4 bg-gradient-to-br from-background to-secondary/50">
      <main className="flex w-full flex-col items-center justify-center">
        <div className="w-full max-w-md animate-bounce-in">
          <Card className="w-full shadow-2xl overflow-hidden bg-card/80 backdrop-blur-sm">
            <CardHeader className="text-center p-6">
              <div className="mx-auto mb-4">
                <Logo />
              </div>
              <CardTitle className="text-3xl font-bold font-headline">Quimo-Quiz Global</CardTitle>
              <CardDescription>¡Pon a prueba tus conocimientos y desafía al mundo!</CardDescription>
            </CardHeader>
            <CardContent className="p-6 pt-0">
              <div className="space-y-4">

                {userError && (
                  <div role="alert" className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
                    <p className="font-semibold">No se pudo conectar con el servidor de juego.</p>
                    <p className="mt-1 text-destructive/90 break-words">{userError.message}</p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="mt-2"
                      onClick={handleRetryAuth}
                      disabled={isRetryingAuth}
                    >
                      {isRetryingAuth ? <Loader className="mr-2 h-4 w-4 animate-spin" /> : null}
                      Reintentar conexión
                    </Button>
                  </div>
                )}

                {isUserLoading && !userError && (
                  <p className="text-center text-sm text-muted-foreground">Conectando con el servidor de juego...</p>
                )}

                <div>
                  <h3 className="mb-3 text-base font-semibold text-center text-foreground/80">Modo de Juego</h3>
                  <div className="grid grid-cols-3 gap-3">
                    {gameModes.map((mode) => {
                      const isSelected = selectedMode === mode.id;
                      const record = getHighScore(selectedCategory, mode.id as GameMode);
                      return (
                        <button
                          type="button"
                          key={mode.id}
                          onClick={() => setSelectedMode(mode.id)}
                          aria-pressed={isSelected}
                          className={cn(
                            'flex flex-col items-center justify-center gap-2 rounded-lg border p-3 text-sm sm:text-base font-medium transition-all duration-200 aspect-square',
                            'hover:shadow-md hover:scale-105 hover:border-primary',
                            selectedMode === mode.id
                              ? 'bg-primary text-primary-foreground border-primary shadow-lg scale-105'
                              : 'bg-card/50'
                          )}
                        >
                          <mode.icon className="h-6 w-6" />
                          <span className="text-xs text-center">{mode.name}</span>
                          {record > 0 && (
                            <div className="flex items-center justify-center gap-1 mt-1">
                              <Trophy className="h-3 w-3 fill-yellow-500" />
                              <span className="text-[10px] font-semibold">{record}</span>
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {selectedMode === 'pvp' && (
                  <div className="space-y-4 animate-in fade-in duration-300 border-t pt-4">
                    <div>
                      <h3 className="mb-2 text-base font-semibold text-center text-foreground/80">Tu Nombre de Jugador</h3>
                      <Input
                        placeholder="Introduce tu nombre..."
                        value={playerName}
                        onChange={(e) => setPlayerName(e.target.value)}
                        className="text-center"
                        disabled={!isReady}
                        maxLength={MAX_PLAYER_NAME}
                        autoComplete="nickname"
                        aria-label="Nombre de jugador"
                      />
                    </div>
                    <div>
                      <h3 className="mb-2 text-base font-semibold text-center text-foreground/80">Categoría del Duelo</h3>
                      <div className="grid grid-cols-4 gap-2 sm:grid-cols-4">
                        {categories.map((category) => {
                          const isSelected = selectedCategory === category.id;
                          const record = getHighScore(category.id, selectedMode as GameMode);
                          const selectedClasses = 'selectedClassName' in category && category.selectedClassName
                            ? category.selectedClassName
                            : 'bg-primary text-primary-foreground border-primary';

                          return (
                            <button
                              type="button"
                              key={category.id}
                              onClick={() => setSelectedCategory(category.id)}
                              aria-pressed={isSelected}
                              disabled={!isReady}
                              className={cn(
                                'flex flex-col items-center justify-center gap-1 rounded-lg border p-2 text-xs sm:text-sm font-medium transition-all duration-200 aspect-square',
                                'hover:shadow-md hover:scale-105 hover:border-primary',
                                isSelected
                                  ? `${selectedClasses} shadow-lg scale-105`
                                  : 'bg-card/50'
                              )}
                            >
                              <category.icon className="h-5 w-5 sm:h-6 sm:w-6" />
                              <span className='text-center'>{category.name}</span>
                              {record > 0 && (
                                <div className="flex items-center justify-center gap-1 mt-1">
                                  <Trophy className="h-3 w-3 fill-yellow-500" />
                                  <span className="text-[10px] font-semibold">{record}</span>
                                </div>
                              )}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <Button type="button" onClick={() => handlePvpAction('create')} disabled={!isReady || isCreatingRoom || isJoiningRoom} className="h-12 text-base">
                        {isCreatingRoom ? <Loader className="animate-spin" /> : <PlusCircle />}
                        Crear Sala
                      </Button>
                      <Button type="button" onClick={() => handlePvpAction('join')} disabled={!isReady || isJoiningRoom || isCreatingRoom} className="h-12 text-base">
                        {isJoiningRoom ? <Loader className="animate-spin" /> : <LogIn />}
                        Unirse a Sala
                      </Button>
                    </div>
                    <div>
                      <Input
                        placeholder="Código de la sala..."
                        value={roomId}
                        onChange={(e) => setRoomId(e.target.value)}
                        className="text-center font-mono uppercase tracking-widest"
                        disabled={!isReady}
                        inputMode="text"
                        autoCapitalize="characters"
                        autoComplete="off"
                        spellCheck={false}
                        maxLength={ROOM_CODE_LENGTH}
                        aria-label="Código de la sala"
                      />
                    </div>
                  </div>
                )}

                {selectedMode !== 'pvp' && (
                  <div className="animate-in fade-in duration-300">
                    <h3 className="mb-3 text-base font-semibold text-center text-foreground/80">Elige una Categoría</h3>
                    <div className="grid grid-cols-4 gap-2 sm:grid-cols-4">
                      {categories.map((category) => {
                        const isSelected = selectedCategory === category.id;
                        const record = getHighScore(category.id, selectedMode as GameMode);
                        const selectedClasses = 'selectedClassName' in category && category.selectedClassName
                          ? category.selectedClassName
                          : 'bg-primary text-primary-foreground border-primary';

                        return (
                          <button
                            type="button"
                            key={category.id}
                            onClick={() => setSelectedCategory(category.id)}
                            aria-pressed={isSelected}
                            className={cn(
                              'flex flex-col items-center justify-center gap-1 rounded-lg border p-2 text-xs sm:text-sm font-medium transition-all duration-200 aspect-square',
                              'hover:shadow-md hover:scale-105 hover:border-primary',
                              isSelected
                                ? `${selectedClasses} shadow-lg scale-105`
                                : 'bg-card/50'
                            )}
                          >
                            <category.icon className="h-5 w-5 sm:h-6 sm:w-6" />
                            <span className='text-center'>{category.name}</span>
                            {record > 0 && (
                              <div className="flex items-center justify-center gap-1 mt-1">
                                <Trophy className="h-3 w-3 fill-yellow-500" />
                                <span className="text-[10px] font-semibold">{record}</span>
                              </div>
                            )}
                          </button>
                        )
                      })}
                    </div>
                    <div className="mt-6">
                      <Button asChild size="lg" className="w-full h-12 sm:h-14 text-lg sm:text-xl bg-accent hover:bg-accent/90 text-accent-foreground shadow-lg hover:shadow-xl transition-shadow" disabled={!isReady}>
                        <Link
                          href={isReady ? `/quiz?category=${selectedCategory}&mode=${selectedMode}` : '#'}
                          onClick={(e) => {
                            if (!isReady) e.preventDefault();
                          }}
                          aria-disabled={!isReady}
                          tabIndex={!isReady ? -1 : undefined}
                        >
                          ¡Empezar!
                        </Link>
                      </Button>
                    </div>
                  </div>
                )}

              </div>
            </CardContent>
          </Card>
        </div>
      </main>

      <footer className="mt-6 flex flex-col items-center gap-2 text-center text-xs text-foreground/60">
        <a href="https://github.com/JoaquinCamino12/QuimoQuiz" target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 hover:text-foreground transition-colors">
          <Github className="h-4 w-4" aria-hidden="true" />
          <span>Ver en GitHub</span>
        </a>
        <span>
          Creado por <a href="https://joaquincamino.netlify.app" target="_blank" rel="noopener noreferrer" className="font-semibold hover:text-foreground underline">Joaquín Camino</a>
        </span>
      </footer>
    </div>
  );
}
