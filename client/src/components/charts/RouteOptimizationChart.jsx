import React from 'react';

// Route candidate comparison chart (SVG/Tailwind only).
// Props: routeComparison [{ strategy, totalDistanceKm, vehicleCount,
// utilizationPct, pickupStops, score }], selectedStrategy.
// All numbers come straight from GET /api/logistics/plan. The selected
// strategy row is highlighted; no claim is made about margin of victory.
export const RouteOptimizationChart = ({ routeComparison = [], selectedStrategy }) => {
  if (!routeComparison || routeComparison.length === 0) return null;

  const maxDist = Math.max(1, ...routeComparison.map((r) => Number(r.totalDistanceKm) || 0));
  const minScore = Math.min(...routeComparison.map((r) => Number(r.score)));
  const maxScore = Math.max(...routeComparison.map((r) => Number(r.score)));
  const tied = minScore === maxScore && routeComparison.length > 1;

  return (
    <div className="bg-slate-900 rounded-2xl p-5 text-white space-y-4">
      <div className="flex items-center justify-between text-xs font-mono text-slate-400">
        <span>Candidate routes — estimated geographic distance (km)</span>
        <span className="px-2 py-0.5 rounded-full bg-white/10 font-bold">
          {routeComparison.length} candidate{routeComparison.length === 1 ? '' : 's'}
        </span>
      </div>

      <div className="space-y-3">
        {routeComparison.map((r) => {
          const isSelected = r.strategy === selectedStrategy;
          const pct = Math.max(2, ((Number(r.totalDistanceKm) || 0) / maxDist) * 100);
          return (
            <div key={r.strategy} className={`rounded-xl p-2.5 ${isSelected ? 'bg-emerald-500/15 border border-emerald-400/40' : ''}`}>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs mb-1">
                <span className="font-bold text-slate-100">
                  {isSelected && <span className="mr-1.5 px-1.5 py-0.5 rounded bg-emerald-500 text-white text-[10px] font-black">SELECTED</span>}
                  {r.strategy}
                </span>
                <span className="font-mono text-slate-300">
                  {r.totalDistanceKm} km · {r.vehicleCount} veh · {r.utilizationPct}% · score {r.score}
                </span>
              </div>
              <div className="h-2.5 bg-slate-800 rounded-md overflow-hidden">
                <div
                  className={`h-full rounded-md transition-all ${isSelected ? 'bg-emerald-400' : 'bg-slate-500'}`}
                  style={{ width: `${pct}%` }}
                />
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                {r.pickupStops} stop{r.pickupStops === 1 ? '' : 's'}
              </div>
            </div>
          );
        })}
      </div>

      {tied && (
        <div className="text-[11px] text-slate-300 border-t border-white/10 pt-2">
          Candidates scored identically — selected by deterministic tiebreaking.
        </div>
      )}
    </div>
  );
};
