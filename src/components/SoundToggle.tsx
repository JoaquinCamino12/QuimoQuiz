'use client';

import { useEffect, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { soundManager } from '@/lib/sounds';

const STORAGE_KEY = 'quimoquiz_muted';

export default function SoundToggle() {
    const [isMuted, setIsMuted] = useState(false);

    useEffect(() => {
        const stored = localStorage.getItem(STORAGE_KEY) === 'true';
        setIsMuted(stored);
        soundManager.setMute(stored);
    }, []);

    const toggle = () => {
        const next = !isMuted;
        setIsMuted(next);
        soundManager.setMute(next);
        localStorage.setItem(STORAGE_KEY, String(next));
    };

    return (
        <Button
            variant="outline"
            size="icon"
            onClick={toggle}
            aria-label={isMuted ? 'Activar sonido' : 'Silenciar sonido'}
            title={isMuted ? 'Activar sonido' : 'Silenciar sonido'}
        >
            {isMuted ? <VolumeX className="h-[1.2rem] w-[1.2rem]" /> : <Volume2 className="h-[1.2rem] w-[1.2rem]" />}
        </Button>
    );
}
