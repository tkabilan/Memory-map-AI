import { useState } from 'react';
import { Camera, MapPin, Upload, X } from 'lucide-react';
import type { GeoLocation } from '../types/memorymap';
import { apiUrl, fallbackGeocodeSearch, parseJsonResponse } from '../lib/http';

interface VisionAnalysis {
  suggestedName: string;
  locationLabel: string;
  confidence: string;
  lat: number | null;
  lng: number | null;
  architecturalFeatures: string;
  historicalContext: string;
  uncertaintyNote: string;
}

interface VisionModalProps {
  onClose: () => void;
  onOpenOnMap: (loc: GeoLocation) => void;
}

export function VisionModal({ onClose, onOpenOnMap }: VisionModalProps) {
  const [preview, setPreview] = useState<string | null>(null);
  const [mimeType, setMimeType] = useState<string>('image/jpeg');
  const [hint, setHint] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VisionAnalysis | null>(null);
  const [correctionName, setCorrectionName] = useState('');

  const handleFile = (file: File) => {
    setError(null);
    setResult(null);
    setMimeType(file.type || 'image/jpeg');
    const reader = new FileReader();
    reader.onload = () => {
      setPreview(String(reader.result));
    };
    reader.readAsDataURL(file);
  };

  const handleAnalyze = async () => {
    if (!preview) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(apiUrl('/api/ai/vision'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: preview,
          mimeType,
          hint: hint.trim() || undefined,
        }),
      });
      const json = await parseJsonResponse<{ analysis: VisionAnalysis }>(res);
      setResult(json.analysis);
      setCorrectionName(json.analysis?.suggestedName || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to analyze image.');
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmLocation = async () => {
    if (!result) return;
    const query = correctionName.trim() || result.suggestedName;
    if (
      result.lat !== null &&
      result.lng !== null &&
      correctionName.trim() === result.suggestedName
    ) {
      onOpenOnMap({
        id: `vision-${Date.now()}`,
        name: result.suggestedName,
        country: result.locationLabel || 'Identified Place',
        region: result.locationLabel || 'AI Vision Identification',
        category: 'Landmark',
        lat: result.lat,
        lng: result.lng,
        description: `${result.architecturalFeatures}\n\n${result.historicalContext}`,
        imageUrl: preview || undefined,
        zoomHint: 15,
      });
      onClose();
      return;
    }

    try {
      let first: {
        id: string;
        name: string;
        country?: string;
        region: string;
        category?: string;
        lat: number;
        lng: number;
        zoomHint?: number;
      } | undefined;
      try {
        const res = await fetch(apiUrl(`/api/geocode/search?q=${encodeURIComponent(query)}`));
        const json = await parseJsonResponse<{ results?: typeof first[] }>(res);
        first = json.results?.[0];
      } catch {
        const fb = await fallbackGeocodeSearch(query);
        first = fb[0];
      }
      if (first) {
        onOpenOnMap({
          id: first.id,
          name: first.name,
          country: first.country || 'World',
          region: first.region,
          category: first.category || 'Landmark',
          lat: first.lat,
          lng: first.lng,
          description: result.historicalContext || result.architecturalFeatures,
          imageUrl: preview || undefined,
          zoomHint: first.zoomHint || 15,
        });
        onClose();
      } else {
        setError('Could not find coordinates for that corrected place name.');
      }
    } catch {
      setError('Failed to locate corrected landmark.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#080E1C]/75 backdrop-blur-md">
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-xl bg-white dark:bg-[#101D32] border border-slate-200 dark:border-slate-700/60 shadow-2xl overflow-hidden text-slate-900 dark:text-slate-100">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-700/60 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Camera className="w-5 h-5 text-[#20D9C2]" />
            <div>
              <h3 className="font-display text-base font-semibold">
                AI Vision Landmark Analysis
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Upload a photograph to identify architectural cues and historical context
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <label className="block border border-dashed border-slate-300 dark:border-slate-600 hover:border-[#20D9C2] rounded-xl p-5 text-center cursor-pointer transition-colors bg-slate-50/50 dark:bg-[#080E1C]/50">
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleFile(file);
              }}
            />
            {preview ? (
              <img
                src={preview}
                alt="Uploaded landmark preview"
                className="max-h-56 mx-auto rounded-lg object-contain"
              />
            ) : (
              <div className="py-6 space-y-2">
                <Upload className="w-8 h-8 text-[#20D9C2] mx-auto" />
                <div className="text-sm font-medium">
                  Select a landmark or street photograph
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  PNG, JPG, or WebP analyzed via geospatial vision intelligence
                </div>
              </div>
            )}
          </label>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={hint}
              onChange={(e) => setHint(e.target.value)}
              placeholder="Optional region or city hint..."
              className="flex-1 px-3 py-2 text-xs rounded-lg bg-slate-100 dark:bg-[#080E1C] border border-slate-200 dark:border-slate-700/60 focus:outline-none focus:border-[#20D9C2]"
            />
            <button
              type="button"
              disabled={!preview || loading}
              onClick={handleAnalyze}
              className="px-4 py-2 rounded-lg bg-[#20D9C2] hover:bg-[#2be8d0] text-[#080E1C] font-semibold text-xs disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
            >
              {loading ? 'Analyzing...' : 'Analyze Photograph'}
            </button>
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/40 text-xs text-rose-500">
              {error}
            </div>
          )}

          {result && (
            <div className="space-y-3 pt-3 border-t border-slate-200 dark:border-slate-700/60 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-slate-500 dark:text-slate-400">
                    Suggested Landmark · Confidence: {result.confidence}
                  </div>
                  <h4 className="font-display text-base font-semibold">
                    {result.suggestedName}
                  </h4>
                  {result.locationLabel && (
                    <div className="text-[#20D9C2] font-medium">
                      {result.locationLabel}
                    </div>
                  )}
                </div>
              </div>

              <div className="space-y-1">
                <div className="font-semibold text-slate-500 dark:text-slate-400">
                  Visible Architectural & Environmental Features
                </div>
                <p className="leading-relaxed text-slate-700 dark:text-slate-300">
                  {result.architecturalFeatures}
                </p>
              </div>

              {result.historicalContext && (
                <div className="space-y-1">
                  <div className="font-semibold text-slate-500 dark:text-slate-400">
                    Historical Context
                  </div>
                  <p className="leading-relaxed text-slate-700 dark:text-slate-300">
                    {result.historicalContext}
                  </p>
                </div>
              )}

              {result.uncertaintyNote && (
                <div className="p-2.5 rounded-lg bg-[#D6B875]/10 border border-[#D6B875]/30 text-[#926C1D] dark:text-[#D6B875]">
                  {result.uncertaintyNote}
                </div>
              )}

              <div className="pt-2 space-y-2">
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Confirm or correct place name before opening on map:
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={correctionName}
                    onChange={(e) => setCorrectionName(e.target.value)}
                    className="flex-1 px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#080E1C] border border-slate-200 dark:border-slate-700/60 text-xs focus:outline-none focus:border-[#20D9C2]"
                  />
                  <button
                    type="button"
                    onClick={handleConfirmLocation}
                    className="px-4 py-2 rounded-lg bg-[#20D9C2] hover:bg-[#2be8d0] text-[#080E1C] font-semibold text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    <span>Open on Map</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
