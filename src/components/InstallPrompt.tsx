'use client';

import { useState, useEffect, useCallback } from 'react';
import { Button } from '@/components/ui/button';
import { Download, X } from 'lucide-react';

const DISMISS_KEY = 'quimoquiz_install_dismissed';

interface BeforeInstallPromptEvent extends Event {
    prompt: () => Promise<void>;
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export default function InstallPrompt() {
    const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);

    useEffect(() => {
        const handler = (e: Event) => {
            e.preventDefault();
            if (localStorage.getItem(DISMISS_KEY) === 'true') return;
            setDeferredPrompt(e as BeforeInstallPromptEvent);
        };

        window.addEventListener('beforeinstallprompt', handler);
        return () => window.removeEventListener('beforeinstallprompt', handler);
    }, []);

    const handleInstallClick = useCallback(async () => {
        if (!deferredPrompt) return;
        await deferredPrompt.prompt();
        const { outcome } = await deferredPrompt.userChoice;
        if (outcome === 'accepted') {
            localStorage.setItem(DISMISS_KEY, 'true');
        }
        setDeferredPrompt(null);
    }, [deferredPrompt]);

    const handleDismiss = useCallback(() => {
        localStorage.setItem(DISMISS_KEY, 'true');
        setDeferredPrompt(null);
    }, []);

    if (!deferredPrompt) return null;

    return (
        <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg border bg-card/95 p-2 shadow-lg backdrop-blur-sm">
            <Button onClick={handleInstallClick} className="gap-2 shadow-sm">
                <Download className="h-4 w-4" />
                Instalar App
            </Button>
            <Button variant="ghost" size="icon" onClick={handleDismiss} aria-label="Descartar">
                <X className="h-4 w-4" />
            </Button>
        </div>
    );
}
