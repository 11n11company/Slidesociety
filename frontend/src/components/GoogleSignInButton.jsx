import React, { useEffect, useRef, useState } from 'react';
import { authApi } from '../services/authApi';

const GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim();

let gisScriptPromise = null;
function loadGoogleIdentityScript() {
  if (typeof window === 'undefined') return Promise.reject(new Error('No window'));
  if (window.google?.accounts?.id) return Promise.resolve();
  if (gisScriptPromise) return gisScriptPromise;

  gisScriptPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[src="https://accounts.google.com/gsi/client"]');
    if (existing) {
      existing.addEventListener('load', () => resolve());
      existing.addEventListener('error', () => reject(new Error('Failed to load Google Sign-In')));
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Failed to load Google Sign-In'));
    document.head.appendChild(script);
  });

  return gisScriptPromise;
}

export default function GoogleSignInButton({ onSuccess, onError }) {
  const containerRef = useRef(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!GOOGLE_CLIENT_ID) return;
    let cancelled = false;

    loadGoogleIdentityScript()
      .then(() => {
        if (cancelled || !containerRef.current || !window.google?.accounts?.id) return;

        window.google.accounts.id.initialize({
          client_id: GOOGLE_CLIENT_ID,
          callback: async (response) => {
            if (!response?.credential) {
              onError?.('Google sign-in did not return a valid token.');
              return;
            }
            setLoading(true);
            try {
              const res = await authApi.googleLogin(response.credential);
              if (res?.success && res?.data?.user) {
                onSuccess?.(res.data.user);
              } else {
                onError?.(res?.error?.message || 'Google sign-in failed.');
              }
            } catch (err) {
              onError?.(err.message || 'Google sign-in failed.');
            } finally {
              setLoading(false);
            }
          }
        });

        containerRef.current.innerHTML = '';
        window.google.accounts.id.renderButton(containerRef.current, {
          theme: 'filled_black',
          size: 'large',
          shape: 'pill',
          text: 'continue_with',
          width: Math.min(containerRef.current.offsetWidth || 320, 360)
        });
      })
      .catch((err) => {
        if (!cancelled) {
          onError?.(err.message || 'Could not load Google Sign-In.');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [onSuccess, onError]);

  if (!GOOGLE_CLIENT_ID) {
    return (
      <div className="p-3 rounded-xl bg-white/5 border border-white/10 text-center text-[11px] text-neutral-400">
        Google Sign-In requires <code className="text-neutral-200">VITE_GOOGLE_CLIENT_ID</code> to be configured.
      </div>
    );
  }

  return (
    <div className="w-full flex flex-col items-center">
      <div
        ref={containerRef}
        style={{ colorScheme: 'light' }}
        className="w-full flex justify-center min-h-[44px]"
      />
      {loading && (
        <span className="text-[11px] text-neutral-400 mt-2">Verifying Google account...</span>
      )}
    </div>
  );
}
