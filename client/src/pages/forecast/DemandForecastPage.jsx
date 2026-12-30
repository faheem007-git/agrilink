import React, { useState, useEffect } from 'react';
import { api } from '../../services/api';
import { DemandForecastChart } from '../../components/charts/DemandForecastChart';
import { TrendingUp, Info, AlertTriangle } from 'lucide-react';

const HORIZONS = [7, 14, 30];

export const DemandForecastPage = ({ onNavigate }) => {
  const [crops, setCrops] = useState([]);
  const [cropId, setCropId] = useState('crop_tomato');
  const [district, setDistrict] = useState('Eluru');
  const [horizon, setHorizon] = useState(14);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    api.getCrops().then((r) => r.crops && setCrops(r.crops)).catch(() => {});
  }, []);

  useEffect(() => {
    const fetchF = async () => {
      if (!district.trim()) return;
      setLoading(true);
      setError('');
      try {
        const res = await api.getDemandForecast({ cropId, district: district.trim(), horizonDays: horizon });
        setData(res);
      } catch (e) {
        setError(e.message || 'Forecast failed');
        setData(null);
      } finally {
        setLoading(false);
      }
    };
    fetchF();
  }, [cropId, district, horizon]);

  const f = data?.forecast;
  const statusBadge =
    f?.status === 'SHORTAGE'
      ? 'bg-rose-100 text-rose-800 border-rose-200'
      : f?.status === 'SURPLUS'
        ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
        : 'bg-amber-100 text-amber-800 border-amber-200';

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-black text-slate-900">AI Demand Forecasting (MVP)</h2>
        <p className="text-xs text-slate-500">
          Demand-primary heuristic from open buyer requirements + order trend signal. Strict district filtering. Price shown as secondary context only.
        </p>
      </div>

      <div className="bg-white rounded-2xl p-5 border border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Crop</label>
          <select value={cropId} onChange={(e) => setCropId(e.target.value)} className="w-full text-xs p-2.5 border border-slate-300 rounded-xl bg-white font-medium">
            {crops.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">District (strict)</label>
          <input value={district} onChange={(e) => setDistrict(e.target.value)} className="w-full text-xs p-2.5 border border-slate-300 rounded-xl" placeholder="Eluru" />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Horizon</label>
          <div className="flex gap-2">
            {HORIZONS.map((h) => (
              <button key={h} onClick={() => setHorizon(h)} className={`px-3 py-2 rounded-xl text-xs font-bold border ${horizon === h ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-slate-600 border-slate-300'}`}>
                {h}d
              </button>
            ))}
          </div>
        </div>
      </div>

      {loading ? (
        <div className="bg-white rounded-2xl p-12 border text-center animate-pulse text-xs font-semibold text-slate-600">
          <TrendingUp className="w-8 h-8 text-emerald-600 mx-auto mb-2 animate-bounce" />
          Computing district-scoped demand forecast...
        </div>
      ) : error ? (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-5 text-xs text-rose-800">{error}</div>
      ) : data && f ? (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white rounded-2xl p-4 border border-slate-200">
              <div className="text-[11px] text-slate-500 font-medium">1. Expected Demand</div>
              <div className="text-2xl font-black text-slate-900">{f.expectedDemandKg.toLocaleString()} <span className="text-xs font-medium">kg</span></div>
              <div className="text-[11px] text-slate-400">{(f.expectedDemandKg / 1000).toFixed(1)} tonnes • {data.horizonDays}d window</div>
            </div>
            <div className="bg-white rounded-2xl p-4 border border-slate-200">
              <div className="text-[11px] text-slate-500 font-medium">2. Current Supply</div>
              <div className="text-2xl font-black text-slate-900">{f.currentSupplyKg.toLocaleString()} <span className="text-xs font-medium">kg</span></div>
              <div className="text-[11px] text-slate-400">{(f.currentSupplyKg / 1000).toFixed(1)} tonnes • {data.district}</div>
            </div>
            <div className="bg-white rounded-2xl p-4 border border-slate-200">
              <div className="text-[11px] text-slate-500 font-medium">3. Supply Gap / Surplus</div>
              <div className={`text-2xl font-black ${f.projectedSupplyGapKg >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                {f.projectedSupplyGapKg >= 0 ? '+' : ''}{f.projectedSupplyGapKg.toLocaleString()} <span className="text-xs font-medium">kg</span>
              </div>
              <div className="text-[11px] text-slate-400">supply − demand</div>
            </div>
            <div className="bg-white rounded-2xl p-4 border border-slate-200">
              <div className="text-[11px] text-slate-500 font-medium">4. Demand Status</div>
              <span className={`inline-block mt-1 px-3 py-1 rounded-full text-sm font-black border ${statusBadge}`}>{f.status}</span>
              <div className="text-[11px] text-slate-400 mt-1">5. Confidence: <strong className="text-slate-700">{data.confidence}</strong></div>
            </div>
          </div>

          <DemandForecastChart forecast={f} />

          <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-4 text-xs text-emerald-950">
            <div className="font-bold mb-1">6. Recommendation (statistical heuristic)</div>
            <p>{data.recommendation}</p>
            <p className="text-[11px] text-emerald-800 mt-1">Method: {data.method} • Trend tilt: {data.signals?.trendAdjustmentPct}% (bounded, not additive) • {data.confidenceReason}</p>
            {f.status === 'SHORTAGE' && f.expectedDemandKg > 0 && f.projectedSupplyGapKg < 0 && (
              <>
                <button
                  onClick={() => onNavigate && onNavigate('procurement-plan', {
                    cropId, district: data.district, requiredQtyKg: Math.abs(f.projectedSupplyGapKg), cropName: data.crop?.name || ''
                  })}
                  className="mt-3 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-md transition"
                >
                  Build Procurement Plan for {Math.abs(f.projectedSupplyGapKg).toLocaleString()} kg shortfall →
                </button>
                <button
                  onClick={() => onNavigate && onNavigate('smart-logistics', {
                    cropId, district: data.district, requiredQtyKg: Math.abs(f.projectedSupplyGapKg), cropName: data.crop?.name || ''
                  })}
                  className="mt-3 ml-2 px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs shadow-md transition"
                >
                  Plan Collection Route →
                </button>
              </>
            )}
          </div>

          {data.insufficientData && (
            <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-xs text-amber-900 flex gap-2">
              <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <span>Limited {data.district} history for {data.crop?.name}. Showing Low-confidence baseline from strictly district-scoped records only — no platform-wide substitution.</span>
            </div>
          )}

          <details className="bg-white border border-slate-200 rounded-2xl p-4 text-xs">
            <summary className="font-bold cursor-pointer text-slate-700">Secondary: market-price context (does not drive status)</summary>
            <p className="mt-2 text-slate-600">
              ₹{data.priceInsight?.min} – ₹{data.priceInsight?.max}/kg (mid ₹{data.priceInsight?.mid}/kg) from {data.signals?.pricePointsUsed} strictly district-scoped price point(s).
            </p>
          </details>

          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex gap-2 text-[11px] text-slate-500">
            <Info className="w-4 h-4 flex-shrink-0 mt-0.5" />
            <span>{data.disclaimer}</span>
          </div>
        </>
      ) : null}
    </div>
  );
};
