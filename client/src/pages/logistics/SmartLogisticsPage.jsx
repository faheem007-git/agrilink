import React, { useState } from 'react';
import { api } from '../../services/api';
import { RouteOptimizationChart } from '../../components/charts/RouteOptimizationChart';
import {
  Truck, MapPin, Navigation, Gauge,
  AlertTriangle, Loader2, Route, Info
} from 'lucide-react';

// Smart Logistics Optimization (Feature 3C Phase 1).
// UI + existing GET /api/logistics/plan integration only. Read-only: never
// submits orders or creates deliveries. Every number shown comes from the
// backend response or is direct formatting of it.
export const SmartLogisticsPage = ({ onNavigate, navCropId, navDistrict, navRequiredQtyKg, navProduceIds }) => {
  const [crops, setCrops] = useState([]);
  const [cropId, setCropId] = useState(navCropId || 'crop_tomato');
  const [district, setDistrict] = useState(navDistrict || 'Eluru');
  const [requiredQtyKg, setRequiredQtyKg] = useState(navRequiredQtyKg || 5499);
  const [vehicleCapacityKg, setVehicleCapacityKg] = useState(10000);
  const [requirementId, setRequirementId] = useState('');
  const [produceIds, setProduceIds] = useState(navProduceIds || '');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [planned, setPlanned] = useState(false);

  React.useEffect(() => {
    api.getCrops().then((r) => r.crops && setCrops(r.crops)).catch(() => {});
  }, []);

  const optimize = async () => {
    setLoading(true);
    setError('');
    setData(null);
    setPlanned(true);
    try {
      const params = requirementId.trim()
        ? { requirementId: requirementId.trim() }
        : { cropId, district: district.trim(), requiredQtyKg };
      if (produceIds.trim()) params.produceIds = produceIds.trim();
      if (vehicleCapacityKg) params.vehicleCapacityKg = vehicleCapacityKg;
      const res = await api.getLogisticsPlan(params);
      setData(res);
    } catch (e) {
      setError(e.message || 'Route optimization failed');
    } finally {
      setLoading(false);
    }
  };

  const statusBadge =
    data?.status === 'FULFILLED'
      ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
      : data?.status === 'PARTIALLY_FULFILLED'
        ? 'bg-amber-100 text-amber-800 border-amber-200'
        : 'bg-slate-200 text-slate-700 border-slate-300';

  // Multi-vehicle total: sum of per-vehicle collection distances (direct sum of backend values).
  const totalCollectionKm = data?.vehicles?.reduce((s, v) => s + (Number(v.estimatedCollectionDistanceKm) || 0), 0);

  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-center gap-2">
          <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-emerald-100 text-emerald-800 uppercase">
            Explainable Optimization • MVP
          </span>
        </div>
        <h2 className="text-2xl font-black text-slate-900 mt-1">Smart Logistics Optimization</h2>
        <p className="text-xs text-slate-500">AI-assisted, explainable route planning for farm collection</p>
      </div>

      {/* Input section */}
      <div className="bg-white rounded-2xl p-5 border border-slate-200 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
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
            <label className="block text-xs font-semibold text-slate-600 mb-1">Required Quantity (kg)</label>
            <input type="number" min="1" value={requiredQtyKg} onChange={(e) => setRequiredQtyKg(e.target.value)} className="w-full text-xs p-2.5 border border-slate-300 rounded-xl" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Vehicle Capacity (kg)</label>
            <input type="number" min="1" value={vehicleCapacityKg} onChange={(e) => setVehicleCapacityKg(e.target.value)} className="w-full text-xs p-2.5 border border-slate-300 rounded-xl" />
          </div>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Requirement ID (optional, uses requirement destination)</label>
          <input value={requirementId} onChange={(e) => setRequirementId(e.target.value)} className="w-full text-xs p-2.5 border border-slate-300 rounded-xl" placeholder="req_1" />
          {produceIds.trim() && (
            <p className="text-[11px] text-emerald-700 mt-1">Using {produceIds.split(',').filter(Boolean).length} supplier lot(s) passed from the procurement plan.</p>
          )}
        </div>
        <button
          onClick={optimize}
          disabled={loading}
          className="px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-xs shadow-md transition flex items-center gap-2"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Route className="w-4 h-4" />}
          {loading ? 'Optimizing collection route...' : 'Optimize Route'}
        </button>
      </div>

      {loading && (
        <div className="bg-white rounded-2xl p-12 border text-center animate-pulse text-xs font-semibold text-slate-600">
          <Truck className="w-8 h-8 text-emerald-600 mx-auto mb-2 animate-bounce" />
          Optimizing collection route...
        </div>
      )}

      {!loading && error && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-5 text-xs text-rose-800 space-y-2">
          <div>{error}</div>
          <button onClick={optimize} className="px-4 py-1.5 rounded-xl bg-rose-700 hover:bg-rose-800 text-white font-bold text-[11px]">Try Again</button>
        </div>
      )}

      {!loading && !error && !planned && (
        <div className="bg-white rounded-2xl p-10 border text-center text-xs text-slate-500">
          <Truck className="w-8 h-8 text-slate-300 mx-auto mb-2" />
          Enter collection requirements to generate an optimized route.
        </div>
      )}

      {!loading && !error && data && (
        <>
          {/* KPI cards */}
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
            <div className="bg-white rounded-2xl p-4 border border-slate-200">
              <div className="text-[11px] text-slate-500 font-medium">Required Quantity</div>
              <div className="text-xl font-black text-slate-900">{data.requiredQtyKg.toLocaleString()} <span className="text-xs font-medium">kg</span></div>
            </div>
            <div className="bg-white rounded-2xl p-4 border border-slate-200">
              <div className="text-[11px] text-slate-500 font-medium">Allocated Quantity</div>
              <div className="text-xl font-black text-slate-900">{data.totalAllocatedKg.toLocaleString()} <span className="text-xs font-medium">kg</span></div>
            </div>
            <div className="bg-white rounded-2xl p-4 border border-slate-200">
              <div className="text-[11px] text-slate-500 font-medium">Coverage</div>
              <div className="text-xl font-black text-emerald-700">{data.coveragePct}%</div>
            </div>
            <div className="bg-white rounded-2xl p-4 border border-slate-200">
              <div className="text-[11px] text-slate-500 font-medium">Vehicles Required</div>
              <div className="text-xl font-black text-slate-900">{data.vehicleCount}</div>
            </div>
            <div className="bg-white rounded-2xl p-4 border border-slate-200">
              <div className="text-[11px] text-slate-500 font-medium">Vehicle Utilization</div>
              <div className="text-xl font-black text-slate-900">{data.summary?.vehicleUtilizationPct}%</div>
            </div>
            <div className="bg-white rounded-2xl p-4 border border-slate-200">
              <div className="text-[11px] text-slate-500 font-medium">Est. Collection Distance</div>
              <div className="text-xl font-black text-slate-900">{totalCollectionKm} <span className="text-xs font-medium">km</span></div>
            </div>
          </div>

          <div>
            <span className={`inline-block px-3 py-1 rounded-full text-sm font-black border ${statusBadge}`}>{data.status}</span>
            {data.status === 'PARTIALLY_FULFILLED' && (
              <span className="ml-2 text-xs text-slate-600">
                Allocated <strong>{data.totalAllocatedKg.toLocaleString()} kg</strong> · Shortfall <strong className="text-rose-700">{data.shortfallKg.toLocaleString()} kg</strong> — full demand was not satisfied.
              </span>
            )}
          </div>

          {data.status === 'NO_SUPPLY' ? (
            <div className="bg-white rounded-2xl p-10 border text-center text-xs text-slate-600">
              <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto mb-2" />
              <div className="font-bold text-sm text-slate-900">No eligible supply found</div>
              <p className="mt-1">No matching produce is currently available in the selected district.</p>
            </div>
          ) : (
            <>
              {/* Recommended route */}
              <div className="bg-white rounded-2xl p-5 border border-slate-200">
                <h4 className="font-bold text-xs uppercase tracking-wider text-slate-900 mb-3">Recommended Route</h4>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
                  <div><span className="text-slate-400 text-[11px]">Selected Strategy</span><div className="font-bold mt-0.5">{data.optimization?.selectedStrategy || data.selectedRoute?.strategy || '—'}</div></div>
                  <div><span className="text-slate-400 text-[11px]">Optimization Score</span><div className="font-bold mt-0.5">{data.selectedRoute?.score ?? '—'}</div></div>
                  <div><span className="text-slate-400 text-[11px]">Estimated Distance</span><div className="font-bold mt-0.5">{data.selectedRoute?.estimatedDistanceKm ?? '—'} km</div></div>
                  <div><span className="text-slate-400 text-[11px]">Vehicle Count</span><div className="font-bold mt-0.5">{data.vehicleCount}</div></div>
                  <div><span className="text-slate-400 text-[11px]">Pickup Stops</span><div className="font-bold mt-0.5">{data.summary?.pickupStops}</div></div>
                </div>
              </div>

              <RouteOptimizationChart routeComparison={data.routeComparison} selectedStrategy={data.optimization?.selectedStrategy} />

              {/* Why this route */}
              <div className="bg-white rounded-2xl p-5 border border-slate-200 text-xs space-y-2">
                <h4 className="font-bold text-xs uppercase tracking-wider text-slate-900">Why this route?</h4>
                <ul className="list-disc pl-5 space-y-1 text-slate-600">
                  {(data.optimization?.explanation || []).map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
                <div className="pt-2 border-t border-slate-100">
                  <div className="font-bold text-slate-800 mb-1">Explainable optimization weights</div>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    <div>Distance — 50%</div>
                    <div>Capacity — 20%</div>
                    <div>Pickup Stops — 15%</div>
                    <div>Load — 10%</div>
                    <div>Feasibility — 5%</div>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1">Heuristic weights are deterministic and are not learned from ML training.</p>
                </div>
              </div>

              {/* Route sequence */}
              <div className="bg-white rounded-2xl p-5 border border-slate-200">
                <h4 className="font-bold text-xs uppercase tracking-wider text-slate-900 mb-3 flex items-center gap-2">
                  <Navigation className="w-4 h-4 text-emerald-600" /> Collection Sequence
                </h4>
                <div className="space-y-0">
                  <div className="flex items-center gap-2 text-[11px] font-black text-slate-500 uppercase">
                    <MapPin className="w-3.5 h-3.5" /> Start
                  </div>
                  {(data.vehicles?.[0]?.stops || []).map((s) => (
                    <div key={s.produceId + s.sequence}>
                      <div className="text-center text-slate-300 text-xs leading-none my-1">↓</div>
                      {s.distanceFromPreviousKm != null && (
                        <div className="text-center text-[11px] font-mono text-slate-500">{s.distanceFromPreviousKm} km</div>
                      )}
                      <div className="text-center text-slate-300 text-xs leading-none my-1">↓</div>
                      <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                        <div className="font-bold text-slate-900">{s.farmerName}</div>
                        <div className="text-[11px] text-slate-500">{s.fpoName || 'Independent Producer'} · {s.produceId}</div>
                        <div className="mt-1 font-mono text-[11px] text-slate-600">
                          {Number(s.allocatedQtyKg).toLocaleString()} kg
                          {s.distanceFromPreviousKm != null && <> · leg {s.distanceFromPreviousKm} km</>}
                          <> · cumulative {s.cumulativeDistanceKm} km</>
                        </div>
                      </div>
                    </div>
                  ))}
                  <div className="text-center text-slate-300 text-xs leading-none my-1">↓</div>
                  <div className="text-center text-[11px] font-black text-slate-500 uppercase">Destination</div>
                </div>
              </div>

              {/* Destination */}
              {data.destinationAvailable ? (
                <div className="bg-white rounded-2xl p-5 border border-slate-200 text-xs">
                  <h4 className="font-bold text-xs uppercase tracking-wider text-slate-900 mb-2">Buyer Destination</h4>
                  {data.vehicles.map((v, i) => (
                    <div key={i} className="flex flex-wrap justify-between gap-2 py-1">
                      <span className="font-semibold">{v.destination?.name}</span>
                      <span className="font-mono text-slate-600">
                        {v.destination?.latitude}, {v.destination?.longitude}
                        {v.estimatedTotalDistanceKm != null && v.estimatedCollectionDistanceKm != null && (
                          <> · final leg {(Math.round((v.estimatedTotalDistanceKm - v.estimatedCollectionDistanceKm) * 10) / 10)} km</>
                        )}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="bg-white rounded-2xl p-5 border border-slate-200 text-xs">
                  <h4 className="font-bold text-xs uppercase tracking-wider text-slate-900 mb-1">Buyer Destination Not Specified</h4>
                  <p className="text-slate-600">Final delivery leg is not included because no destination coordinates were provided.</p>
                </div>
              )}

              {/* Vehicle cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {data.vehicles.map((v, i) => (
                  <div key={i} className="bg-white rounded-2xl p-5 border border-slate-200 text-xs space-y-2">
                    <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
                      <Truck className="w-4 h-4 text-emerald-600" /> Vehicle {i + 1}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div><span className="text-slate-400 text-[11px]">Capacity</span><div className="font-bold">{v.capacityKg.toLocaleString()} kg</div></div>
                      <div><span className="text-slate-400 text-[11px]">Load</span><div className="font-bold">{v.loadKg.toLocaleString()} kg</div></div>
                      <div><span className="text-slate-400 text-[11px]">Utilization</span><div className="font-bold">{v.utilizationPct}%</div></div>
                      <div><span className="text-slate-400 text-[11px]">Pickup Stops</span><div className="font-bold">{v.stops.length}</div></div>
                    </div>
                    <div className="h-2.5 bg-slate-100 rounded-md overflow-hidden">
                      <div className="h-full bg-emerald-500 rounded-md" style={{ width: `${Math.min(100, v.utilizationPct)}%` }} />
                    </div>
                    <div><span className="text-slate-400 text-[11px]">Estimated Distance</span><div className="font-bold">{v.estimatedTotalDistanceKm} km</div></div>
                  </div>
                ))}
              </div>

              {/* Efficiency + disclaimer */}
              <div className="bg-white rounded-2xl p-5 border border-slate-200 text-xs space-y-2">
                <h4 className="font-bold text-xs uppercase tracking-wider text-slate-900 flex items-center gap-2">
                  <Gauge className="w-4 h-4 text-emerald-600" /> Logistics Efficiency
                </h4>
                <ul className="list-disc pl-5 space-y-1 text-slate-600">
                  <li>Consolidated farmer collection in one planned sequence.</li>
                  <li>Fewer unnecessary collection trips via capacity-aware packing.</li>
                  <li>Vehicle capacity awareness on every vehicle.</li>
                  <li>Distance-aware pickup ordering.</li>
                  <li>Transparent route reasoning in the comparison above.</li>
                </ul>
              </div>

              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex gap-2 text-[11px] text-slate-500">
                <Info className="w-4 h-4 flex-shrink-0 mt-0.5" />
                <span>Distances are estimated geographic distances calculated using supplier coordinates. This MVP does not use live road-network distances, traffic conditions, road restrictions, or real-time fleet dispatch.</span>
              </div>
            </>
          )}
        </>
      )}

    </div>
  );
};
