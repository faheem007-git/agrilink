import React from 'react';

// Procurement plan coverage chart: Required vs Allocated + shortfall.
// SVG/Tailwind only. Props: plan { requiredQtyKg, allocatedKg, shortfallKg, coveragePct, status }
export const ProcurementPlanChart = ({ plan }) => {
  if (!plan) return null;
  const { requiredQtyKg, allocatedKg, shortfallKg, coveragePct, status } = plan;
  const maxVal = Math.max(requiredQtyKg, allocatedKg, 1);
  const allocatedPct = Math.max(requiredQtyKg > 0 ? 2 : 0, (allocatedKg / maxVal) * 100);
  const shortfallPct = requiredQtyKg > 0 ? (shortfallKg / maxVal) * 100 : 0;

  return (
    <div className="bg-slate-900 rounded-2xl p-5 text-white space-y-4">
      <div className="flex items-center justify-between text-xs font-mono text-slate-400">
        <span>Required vs Allocated (kg)</span>
        <span className="px-2 py-0.5 rounded-full bg-white/10 font-bold">{status}</span>
      </div>

      <div className="space-y-3 text-xs">
        <div>
          <div className="flex justify-between font-semibold text-slate-200 mb-1">
            <span>Required quantity</span>
            <span>{requiredQtyKg.toLocaleString()} kg</span>
          </div>
          <div className="h-3 bg-slate-800 rounded-md overflow-hidden">
            <div className="h-full bg-blue-400 rounded-md transition-all" style={{ width: '100%' }} />
          </div>
        </div>
        <div>
          <div className="flex justify-between font-semibold text-slate-200 mb-1">
            <span>Allocated quantity</span>
            <span>{allocatedKg.toLocaleString()} kg ({coveragePct}%)</span>
          </div>
          <div className="h-3 bg-slate-800 rounded-md overflow-hidden">
            <div className="h-full bg-emerald-400 rounded-md transition-all" style={{ width: `${allocatedPct}%` }} />
          </div>
        </div>
        {shortfallKg > 0 && (
          <div>
            <div className="flex justify-between font-semibold text-rose-300 mb-1">
              <span>Shortfall — visually flagged</span>
              <span>{shortfallKg.toLocaleString()} kg</span>
            </div>
            <div className="h-3 bg-slate-800 rounded-md overflow-hidden">
              <div
                className="h-full rounded-md transition-all"
                style={{
                  width: `${Math.max(2, shortfallPct)}%`,
                  backgroundImage: 'repeating-linear-gradient(45deg,#fb7185,#fb7185 6px,#881337 6px,#881337 12px)'
                }}
              />
            </div>
          </div>
        )}
      </div>

      <div className="text-xs font-bold border-t border-white/10 pt-3">
        {status === 'FULFILLED' && (
          <span className="text-emerald-300">100% of required quantity can be fulfilled</span>
        )}
        {status === 'PARTIALLY_FULFILLED' && (
          <span className="text-rose-300">{shortfallKg.toLocaleString()} kg shortfall remains</span>
        )}
        {status === 'NO_SUPPLY' && (
          <span className="text-slate-300">No eligible supply found in this district</span>
        )}
      </div>
    </div>
  );
};
