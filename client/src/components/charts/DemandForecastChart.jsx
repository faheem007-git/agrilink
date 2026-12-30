import React from 'react';

// Demand-first SVG bar: Expected Demand vs Current Supply + gap annotation.
// Props: forecast { expectedDemandKg, currentSupplyKg, projectedSupplyGapKg, status }
export const DemandForecastChart = ({ forecast }) => {
  if (!forecast) return null;
  const { expectedDemandKg, currentSupplyKg, projectedSupplyGapKg, status } = forecast;
  const maxVal = Math.max(expectedDemandKg, currentSupplyKg, 1);
  const demandPct = Math.max(2, (expectedDemandKg / maxVal) * 100);
  const supplyPct = Math.max(2, (currentSupplyKg / maxVal) * 100);
  const statusColor =
    status === 'SHORTAGE' ? 'bg-rose-500' : status === 'SURPLUS' ? 'bg-emerald-500' : 'bg-amber-500';
  const gapLabel =
    projectedSupplyGapKg >= 0
      ? `+${projectedSupplyGapKg.toLocaleString()} kg surplus`
      : `${projectedSupplyGapKg.toLocaleString()} kg shortfall`;

  return (
    <div className="bg-slate-900 rounded-2xl p-5 text-white space-y-4">
      <div className="flex items-center justify-between text-xs font-mono text-slate-400">
        <span>Demand vs Supply (kg, strict district)</span>
        <span className="px-2 py-0.5 rounded-full bg-white/10 font-bold">{status}</span>
      </div>
      <div className="space-y-3 text-xs">
        <div>
          <div className="flex justify-between font-semibold text-slate-200 mb-1">
            <span>Expected Demand</span>
            <span>{expectedDemandKg.toLocaleString()} kg</span>
          </div>
          <div className="h-3 bg-slate-800 rounded-md overflow-hidden">
            <div className="h-full bg-blue-400 rounded-md transition-all" style={{ width: `${demandPct}%` }} />
          </div>
        </div>
        <div>
          <div className="flex justify-between font-semibold text-slate-200 mb-1">
            <span>Current Supply</span>
            <span>{currentSupplyKg.toLocaleString()} kg</span>
          </div>
          <div className="h-3 bg-slate-800 rounded-md overflow-hidden">
            <div className={`h-full ${statusColor} rounded-md transition-all`} style={{ width: `${supplyPct}%` }} />
          </div>
        </div>
      </div>
      <div className="text-xs font-mono text-slate-300 border-t border-white/10 pt-3">
        Gap (supply − demand): <span className="font-bold text-white">{gapLabel}</span>
      </div>
    </div>
  );
};
