import React from 'react';

// Supply composition by pool (SVG/Tailwind only, existing dark-card pattern).
// Props: pools [{ fpoName, totalAvailableKg, farmerCount }].
// All values come straight from GET /api/pools.
export const PoolChart = ({ pools = [] }) => {
  if (!pools || pools.length === 0) return null;
  const maxKg = Math.max(1, ...pools.map((p) => Number(p.totalAvailableKg) || 0));

  return (
    <div className="bg-slate-900 rounded-2xl p-5 text-white space-y-4">
      <div className="flex items-center justify-between text-xs font-mono text-slate-400">
        <span>Supply composition by pool (kg available)</span>
        <span className="px-2 py-0.5 rounded-full bg-white/10 font-bold">
          {pools.length} pool{pools.length === 1 ? '' : 's'}
        </span>
      </div>
      <div className="space-y-3">
        {pools.map((p) => {
          const pct = Math.max(2, ((Number(p.totalAvailableKg) || 0) / maxKg) * 100);
          return (
            <div key={p.poolKey || p.fpoName}>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs mb-1">
                <span className="font-bold text-slate-100 truncate">{p.fpoName}</span>
                <span className="font-mono text-slate-300">
                  {Number(p.totalAvailableKg).toLocaleString()} kg · {p.farmerCount} farmer{p.farmerCount === 1 ? '' : 's'}
                </span>
              </div>
              <div className="h-2.5 bg-slate-800 rounded-md overflow-hidden">
                <div className="h-full bg-emerald-400 rounded-md transition-all" style={{ width: `${pct}%` }} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
