import { useEffect, useState } from 'react';
import { Compass } from 'lucide-react';

interface LoadingSplashProps {
  onComplete: () => void;
}

export function LoadingSplash({ onComplete }: LoadingSplashProps) {
  const [fading, setFading] = useState(false);

  useEffect(() => {
    const fadeTimer = setTimeout(() => setFading(true), 700);
    const doneTimer = setTimeout(() => onComplete(), 1000);
    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(doneTimer);
    };
  }, [onComplete]);

  return (
    <div
      className={`fixed inset-0 z-[9999] flex flex-col items-center justify-center bg-[#080E1C] text-slate-100 transition-opacity duration-300 ${
        fading ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
      aria-label="Loading MemoryMap AI"
    >
      <div className="relative flex items-center justify-center w-28 h-28 mb-7">
        <div className="absolute inset-0 rounded-full border border-[#20D9C2]/25 shadow-[0_0_50px_rgba(32,217,194,0.14)]" />
        <svg
          viewBox="0 0 120 120"
          className="w-24 h-24 animate-[spin_9s_linear_infinite]"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="mm-globe-grad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#20D9C2" stopOpacity="0.95" />
              <stop offset="55%" stopColor="#438BFF" stopOpacity="0.8" />
              <stop offset="100%" stopColor="#D6B875" stopOpacity="0.7" />
            </linearGradient>
          </defs>
          <circle
            cx="60"
            cy="60"
            r="46"
            fill="none"
            stroke="url(#mm-globe-grad)"
            strokeWidth="1.25"
          />
          <ellipse
            cx="60"
            cy="60"
            rx="22"
            ry="46"
            fill="none"
            stroke="#438BFF"
            strokeOpacity="0.45"
            strokeWidth="1"
          />
          <ellipse
            cx="60"
            cy="60"
            rx="38"
            ry="46"
            fill="none"
            stroke="#20D9C2"
            strokeOpacity="0.25"
            strokeWidth="1"
          />
          <line x1="14" y1="60" x2="106" y2="60" stroke="#20D9C2" strokeOpacity="0.35" strokeWidth="1" />
          <path d="M 21 38 Q 60 44 99 38" fill="none" stroke="#438BFF" strokeOpacity="0.35" strokeWidth="1" />
          <path d="M 21 82 Q 60 76 99 82" fill="none" stroke="#438BFF" strokeOpacity="0.35" strokeWidth="1" />
        </svg>
        <div className="absolute flex items-center justify-center w-10 h-10 rounded-xl bg-[#101D32] border border-[#20D9C2]/40 shadow-lg">
          <Compass className="w-5 h-5 text-[#20D9C2]" />
        </div>
      </div>

      <div className="text-center space-y-1.5">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-white">
          MemoryMap <span className="text-[#20D9C2]">AI</span>
        </h1>
        <p className="text-xs text-slate-400 tracking-wide">
          Explore the World. Remember Everything.
        </p>
      </div>
    </div>
  );
}
